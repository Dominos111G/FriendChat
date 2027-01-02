import bcrypt from 'bcryptjs';
import { createHash, randomBytes } from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import util from 'node:util';

import { 
  getUsersCollection, getMessagesCollection, 
  getLoginDetailsCollection, getTokensCollection,
  getReportsCollection
} from './firebaseController.js';
import { sendActivationEmail, sendPasswordResetEmail } from '../verification/mailer.js';
import { validateBirthday } from './profileValidation.js';
import { isEuropeanCountry } from './countryOptions.js';
import { connectedUsers } from '../holders/usersHolder.js';

function isDeletedAccount(userData) {
  return Boolean(userData.deletedAt);
}

// Formatuje dokument Firestore do danych zapisanych w sesji Express.
function getSessionUser(userDoc) {
  const userData = userDoc.data();
  return {
    id: userDoc.id,
    username: userData.username,
    email: userData.email,
    birthday: userData.birthday,
    age: userData.age,
    gender: userData.gender,
    country: userData.country,
    permissions: userData.permissions
  };
}

export async function loginUser(req, res) {
  try {
    // Weryfikuje dane logowania, aktywność konta i hasło hashowane bcrypt.
    const username = req.body.username;
    const password = req.body.password;
    const remember = (Boolean(req.body.remember) || false);

    if (!username || !password) {
      return res.status(400).json({ success: false, message: 'Some required fields are missing.' });
    }

    const usersRef = getUsersCollection();
    const snapshot = await usersRef.where('username', '==', username).get();
    if (snapshot.empty) {
      return res.status(401).json({ success: false, message: 'Invalid username or password.' });
    }

    const userDoc = snapshot.docs.find((doc) => !isDeletedAccount(doc.data()));
    if (!userDoc) {
      return res.status(401).json({ success: false, message: 'Invalid username or password.' });
    }
    const userData = userDoc.data();

    if (!userData.isActive) {
      return res.status(403).json({ success: false, message: 'Account is not verified.' });
    }

    const passwordMatch = await bcrypt.compare(password, userData.passwordHash);
    if (!passwordMatch) {
      return res.status(401).json({ success: false, message: 'Invalid username or password.' });
    }

    const asyncOperations = [];

    // Opcjonalny token pozwala przywrócić sesję po zamknięciu przeglądarki.
    if (remember) {
      const rememberToken = randomBytes(32).toString('base64url');
      const tokensRef = getTokensCollection();
      
      asyncOperations.push(
        tokensRef.add({
          token: rememberToken,
          userId: userDoc.id,
          createdAt: FieldValue.serverTimestamp(),
          expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
        })
      );
      
      res.cookie('userToken', rememberToken, { httpOnly: true, maxAge: 30 * 24 * 60 * 60 * 1000 });
    }

    const loginDetailsRef = getLoginDetailsCollection();
    
    asyncOperations.push(
      loginDetailsRef.add({
        userId: userDoc.id,
        ip: req.ip,
        userAgent: req.get('user-agent'),
        remember: remember,
        loginAt: FieldValue.serverTimestamp()
      }),
      usersRef.doc(userDoc.id).update({ lastLogin: FieldValue.serverTimestamp() })
    );

    await Promise.all(asyncOperations);

    req.session.user = { 
      id: userDoc.id, 
      username: userData.username, 
      email: userData.email,
      birthday: userData.birthday,
      age: userData.age,
      gender: userData.gender,
      country: userData.country,
      permissions: userData.permissions 
    };

    const saveSession = util.promisify(req.session.save.bind(req.session));
    await saveSession();

    return res.status(200).json({ success: true, message: 'Login successful.' });
  } catch (err) {
    console.error('Error while logging in:', err);
    return res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

export async function registerUser(req, res) {
  try {
    // Waliduje profil i dane dostępowe przed utworzeniem nieaktywnego konta.
    const username = String(req.body.username || '').trim();
    const email = String(req.body.email || '').trim();
    const password = req.body.password;
    const birthdayStr = String(req.body.birthday);

    if (!username || !email || !password || !birthdayStr) {
      return res.status(400).json({ success: false, message: 'Some required fields are missing.' });
    }

    const birthday = new Date(birthdayStr);
    if (isNaN(birthday.getTime())) {
      return res.status(400).json({ success: false, message: 'Invalid birthday format.' });
    }
    const today = new Date();
    let age = today.getFullYear() - birthday.getFullYear();
    const monthDifference = today.getMonth() - birthday.getMonth();
    if (monthDifference < 0 || (monthDifference === 0 && today.getDate() < birthday.getDate())) {
      age--;
    }
    if (age < 18) {
      return res.status(400).json({ success: false, message: 'You must be at least 18 years old.' });
    }

    if (username.length < 3 || username.length > 20) {
      return res.status(400).json({ success: false, message: 'Username must be between 3 and 20 characters long.' });
    }

    if (!/^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(email)) {
      return res.status(400).json({ success: false, message: 'Invalid email format.' });
    }

    if (password.length < 8 || !/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/[0-9]/.test(password)) {
      return res.status(400).json({ success: false, message: 'Password must meet the required criteria.' });
    }

    const usersRef = getUsersCollection();
    const [usernameSnapshot, emailSnapshot] = await Promise.all([
      usersRef.where('username', '==', username).get(),
      usersRef.where('email', '==', email).get()
    ]);

    if (usernameSnapshot.docs.some((doc) => !isDeletedAccount(doc.data()))) {
      return res.status(409).json({ success: false, message: 'Username already exists.' });
    }
    if (emailSnapshot.docs.some((doc) => !isDeletedAccount(doc.data()))) {
      return res.status(409).json({ success: false, message: 'Email already exists.' });
    }

    const verifyCode = Math.random().toString(36).slice(2, 8).toUpperCase();
    const passwordHash = await bcrypt.hash(password, 10);

    // Konto musi zostać zweryfikowane kodem wysłanym na adres e-mail.
    const userRef = await usersRef.add({ 
      username, 
      email, 
      passwordHash, 
      isActive: false,
      verifyCode, 
      verifyExpiresAt: new Date(Date.now() + 3 * 60 * 60 * 1000),
      verifyEmailSentAt: new Date(),
      birthday: birthdayStr,
      age,
      createdAt: FieldValue.serverTimestamp(),
      permissions: 0,
      lastLogin: null
    });

    const mailResult = await sendActivationEmail(email, verifyCode);
    if (!mailResult.success) {
      await userRef.update({ verifyEmailSentAt: null });
      return res.status(502).json({
        success: false,
        message: 'Account created, but the verification email could not be sent. Please request another email.'
      });
    }

    return res.status(200).json({ success: true, message: 'Registration successful. Please verify your account.' });
  } catch (err) {
    console.error('Error while registering user:', err);
    return res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

export async function userLogout(req, res) {
  try {
    const rememberToken = req.headers.cookie
      ?.split(';')
      .map((cookie) => cookie.trim())
      .find((cookie) => cookie.startsWith('userToken='))
      ?.slice('userToken='.length);

    const destroySession = util.promisify(req.session.destroy.bind(req.session));
    await destroySession();

    res.clearCookie('connect.sid', { path: '/' });
    res.clearCookie('userToken', { path: '/' });

    if (rememberToken) {
      const tokensRef = getTokensCollection();
      const snapshot = await tokensRef.where('token', '==', rememberToken).get();
      await Promise.all(snapshot.docs.map((tokenDoc) => tokenDoc.ref.delete()));
    }

    return res.redirect(303, '/');
  } catch (err) {
    console.error('Error while logging out:', err);
    return res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

export async function restoreUserFromToken(req) {
  // Odtwarza sesję użytkownika na podstawie ważnego tokena „remember me”.
  if (req.session?.user?.id) {
    return false;
  }

  const rememberToken = req.headers.cookie
    ?.split(';')
    .map((cookie) => cookie.trim())
    .find((cookie) => cookie.startsWith('userToken='))
    ?.slice('userToken='.length);

  if (!rememberToken) {
    return false;
  }

  const tokensRef = getTokensCollection();
  const snapshot = await tokensRef.where('token', '==', rememberToken).get();
  if (snapshot.empty) {
    return false;
  }

  const tokenData = snapshot.docs[0].data();
  const expiresAt = tokenData.expiresAt?.toDate?.() ?? tokenData.expiresAt;
  if (expiresAt) {
    const expiresAtTime = new Date(expiresAt).getTime();
    if (!Number.isFinite(expiresAtTime) || expiresAtTime <= Date.now()) {
      return false;
    }
  }

  const userDoc = await getUsersCollection().doc(tokenData.userId).get();
  if (!userDoc.exists || !userDoc.data().isActive || isDeletedAccount(userDoc.data())) {
    return false;
  }

  req.session.user = getSessionUser(userDoc);
  const saveSession = util.promisify(req.session.save.bind(req.session));
  await saveSession();
  return true;
}

export async function resendVerificationEmail(req, res) {
  try {
    // Generuje nowy kod tylko po pomyślnej transakcji i zakończeniu cooldownu.
    const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
    if (!email) {
      return res.status(400).json({ success: false, message: 'Email is required.' });
    }
    if (!/^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(email)) {
      return res.status(400).json({ success: false, message: 'Invalid email format.' });
    }

    const usersRef = getUsersCollection();
    const snapshot = await usersRef.where('email', '==', email).get();
    const userDoc = snapshot.docs.find((doc) => !isDeletedAccount(doc.data()));
    if (!userDoc) {
      return res.status(404).json({ success: false, message: 'No unverified account found for this email.' });
    }

    const userRef = userDoc.ref;
    const verification = await usersRef.firestore.runTransaction(async (transaction) => {
      const userSnapshot = await transaction.get(userRef);
      if (!userSnapshot.exists || userSnapshot.data().isActive) {
        return { alreadyVerified: true };
      }

      const userData = userSnapshot.data();
      const lastSentAt = userData.verifyEmailSentAt;
      const lastSentTime = lastSentAt instanceof Date
        ? lastSentAt.getTime()
        : lastSentAt?.toMillis?.();
      const now = Date.now();
      const cooldownMs = 2 * 60 * 1000;
      if (Number.isFinite(lastSentTime) && now - lastSentTime < cooldownMs) {
        return {
          retryAfterSeconds: Math.ceil((cooldownMs - (now - lastSentTime)) / 1000)
        };
      }

      const code = Math.random().toString(36).slice(2, 8).toUpperCase();
      transaction.update(userRef, {
        verifyCode: code,
        verifyExpiresAt: new Date(now + 3 * 60 * 60 * 1000),
        verifyEmailSentAt: new Date(now)
      });
      return { code };
    });

    if (verification.alreadyVerified) {
      return res.status(400).json({ success: false, message: 'Account is already verified.' });
    }
    if (verification.retryAfterSeconds !== undefined) {
      return res.status(429).json({
        success: false,
        message: 'You can request another verification email in two minutes.',
        retryAfterSeconds: verification.retryAfterSeconds
      });
    }

    const mailResult = await sendActivationEmail(email, verification.code);
    if (!mailResult.success) {
      return res.status(502).json({ success: false, message: 'Could not send verification email. Please try again later.' });
    }

    return res.status(200).json({ success: true, message: 'Verification email sent.' });
  } catch (err) {
    console.error('Error while resending verification email:', err);
    return res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

export async function requestPasswordReset(req, res) {
  try {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
    if (!/^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(email)) {
      return res.status(400).json({ success: false, message: 'A valid email address is required.' });
    }

    const usersRef = getUsersCollection();
    const snapshot = await usersRef.where('email', '==', email).get();
    const userDoc = snapshot.docs.find((doc) => {
      const userData = doc.data();
      return userData.isActive && !isDeletedAccount(userData);
    });
    if (!userDoc) {
      return res.status(200).json({
        success: true,
        message: 'If an active account exists for this email, a password reset link will be sent.'
      });
    }

    const userRef = userDoc.ref;
    const rawToken = randomBytes(32).toString('base64url');
    const tokenHash = createHash('sha256').update(rawToken).digest('hex');
    const now = Date.now();
    const resetRequest = await usersRef.firestore.runTransaction(async (transaction) => {
      const userSnapshot = await transaction.get(userRef);
      if (!userSnapshot.exists) {
        return { shouldSend: false };
      }

      const userData = userSnapshot.data();
      if (!userData.isActive || isDeletedAccount(userData)) {
        return { shouldSend: false };
      }

      const lastSentAt = userData.passwordResetEmailSentAt;
      const lastSentTime = lastSentAt instanceof Date
        ? lastSentAt.getTime()
        : lastSentAt?.toMillis?.();
      if (Number.isFinite(lastSentTime) && now - lastSentTime < 2 * 60 * 1000) {
        return { shouldSend: false };
      }

      transaction.update(userRef, {
        passwordResetTokenHash: tokenHash,
        passwordResetExpiresAt: new Date(now + 60 * 60 * 1000),
        passwordResetEmailSentAt: new Date(now)
      });
      return { shouldSend: true };
    });

    if (resetRequest.shouldSend) {
      const mailResult = await sendPasswordResetEmail(email, rawToken);
      if (!mailResult.success) {
        await usersRef.firestore.runTransaction(async (transaction) => {
          const userSnapshot = await transaction.get(userRef);
          if (userSnapshot.exists &&
              userSnapshot.data().passwordResetTokenHash === tokenHash) {
            transaction.update(userRef, {
              passwordResetTokenHash: null,
              passwordResetExpiresAt: null,
              passwordResetEmailSentAt: null
            });
          }
        });
        return res.status(502).json({
          success: false,
          message: 'Could not send the password reset email. Please try again later.'
        });
      }
    }

    return res.status(200).json({
      success: true,
      message: 'If an active account exists for this email, a password reset link will be sent.'
    });
  } catch (err) {
    console.error('Error while requesting password reset:', err);
    return res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

export async function resetPassword(req, res) {
  try {
    const token = typeof req.body?.token === 'string' ? req.body.token : '';
    const newPassword = req.body?.password;
    if (!token || typeof newPassword !== 'string') {
      return res.status(400).json({ success: false, message: 'Reset token and new password are required.' });
    }
    if (newPassword.length < 8 || !/[A-Z]/.test(newPassword) ||
        !/[a-z]/.test(newPassword) || !/[0-9]/.test(newPassword)) {
      return res.status(400).json({ success: false, message: 'Password must meet the required criteria.' });
    }

    const tokenHash = createHash('sha256').update(token).digest('hex');
    const usersRef = getUsersCollection();
    const snapshot = await usersRef.where('passwordResetTokenHash', '==', tokenHash).get();
    if (snapshot.empty) {
      return res.status(400).json({ success: false, message: 'Reset link is invalid or expired.' });
    }

    const userRef = snapshot.docs[0].ref;
    const passwordHash = await bcrypt.hash(newPassword, 10);
    const wasReset = await usersRef.firestore.runTransaction(async (transaction) => {
      const userSnapshot = await transaction.get(userRef);
      const userData = userSnapshot.data();
      const expiresAt = userData?.passwordResetExpiresAt;
      const expiresAtTime = expiresAt?.toMillis?.() ?? new Date(expiresAt).getTime();
      if (!userSnapshot.exists || userData.passwordResetTokenHash !== tokenHash ||
          !Number.isFinite(expiresAtTime) || expiresAtTime <= Date.now()) {
        return false;
      }

      transaction.update(userRef, {
        passwordHash,
        passwordResetTokenHash: null,
        passwordResetExpiresAt: null
      });
      return true;
    });

    if (!wasReset) {
      return res.status(400).json({ success: false, message: 'Reset link is invalid or expired.' });
    }

    const rememberTokens = await getTokensCollection().where('userId', '==', userRef.id).get();
    await Promise.all(rememberTokens.docs.map((tokenDoc) => tokenDoc.ref.delete()));
    return res.status(200).json({ success: true, message: 'Password reset successfully.' });
  } catch (err) {
    console.error('Error while resetting password:', err);
    return res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

export async function isPasswordResetTokenValid(token) {
  if (typeof token !== 'string' || !token) {
    return false;
  }

  const tokenHash = createHash('sha256').update(token).digest('hex');
  const snapshot = await getUsersCollection()
    .where('passwordResetTokenHash', '==', tokenHash)
    .get();
  if (snapshot.empty) {
    return false;
  }

  const userData = snapshot.docs[0].data();
  const expiresAt = userData.passwordResetExpiresAt;
  const expiresAtTime = expiresAt?.toMillis?.() ?? new Date(expiresAt).getTime();
  return Boolean(userData.isActive) && Number.isFinite(expiresAtTime) && expiresAtTime > Date.now();
}

export async function verifyUser(req, res) {
  try {
    // Aktywuje konto po sprawdzeniu kodu i czasu jego ważności.
    const email = String(req.body.email || '').trim();
    const code = String(req.body.code || '').trim();

    if (!email || !code) {
      return res.status(400).json({ success: false, message: 'Some required fields are missing.' });
    }

    const usersRef = getUsersCollection();
    const snapshot = await usersRef.where('email', '==', email).get();
    const userDoc = snapshot.docs.find((doc) => !isDeletedAccount(doc.data()));
    if (!userDoc) {
      return res.status(401).json({ success: false, message: 'User not found.' });
    }

    const userData = userDoc.data();

    if (userData.isActive) {
      return res.status(400).json({ success: false, message: 'Account is already verified.' });
    }

    if (userData.verifyCode !== code) {
      return res.status(400).json({ success: false, message: 'Invalid verification code.' });
    }

    if (userData.verifyExpiresAt && userData.verifyExpiresAt.toDate() < new Date()) {
      return res.status(400).json({ success: false, message: 'Verification code has expired.' });
    }

    await usersRef.doc(userDoc.id).update({
      isActive: true,
      verifyCode: null,
      verifyExpiresAt: null
    });

    return res.status(200).json({ success: true, message: 'Account verified successfully.' });
  } catch (err) {
    console.error('Error while verifying account:', err);
    return res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

export async function verifyUserToken(req, res) {
  try {
    const token = String(req.body.token || '').trim();

    if (!token) {
      return res.status(400).json({ success: false, message: 'Token is required.' });
    }

    const tokensRef = getTokensCollection();
    const snapshot = await tokensRef.where('token', '==', token).get();
    if (snapshot.empty) {
      return res.status(401).json({ success: false, message: 'Token is invalid or expired.' });
    }

    const tokenDoc = snapshot.docs[0];
    const tokenData = tokenDoc.data();
    if (tokenData.expiresAt && tokenData.expiresAt.toDate() < new Date()) {
      return res.status(401).json({ success: false, message: 'Token is invalid or expired.' });
    }

    const usersRef = getUsersCollection();
    const userDoc = await usersRef.doc(tokenData.userId).get();
    
    if (!userDoc.exists || !userDoc.data().isActive || isDeletedAccount(userDoc.data())) {
      return res.status(401).json({ success: false, message: 'User associated with token not found.' });
    }
    
    req.session.user = getSessionUser(userDoc);

    const saveSession = util.promisify(req.session.save.bind(req.session));
    await saveSession();

    return res.status(200).json({ success: true, message: 'Token is valid.' });
  } catch (err) {
    console.error('Error while verifying token:', err);
    return res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

export async function updateMain(req, res) {
  try {
    // Aktualizuje nazwę użytkownika, e-mail albo hasło na podstawie akcji.
    const userId = req.session?.user?.id;
    if (!userId) {
      return res.status(401).json({ success: false, message: 'User is not authenticated.' });
    }
    const body = req.body || {};
    const action = typeof body.action === 'string' ? body.action.trim() : '';
    if (!action) {
      return res.status(400).json({ success: false, message: 'Action is required.' });
    }

    const usersRef = getUsersCollection();
    const userRef = usersRef.doc(userId);
    const userSnapshot = await userRef.get();
    if (!userSnapshot.exists || isDeletedAccount(userSnapshot.data())) {
      return res.status(401).json({ success: false, message: 'Couldn\'t find user.' });
    }

    if (action === 'updateUsername') {
      const newUsername = typeof body.username === 'string' ? body.username.trim() : '';
      if (!newUsername) {
        return res.status(400).json({ success: false, message: 'Username is required.' });
      }

      if (newUsername.length < 3 || newUsername.length > 20) {
        return res.status(400).json({ success: false, message: 'Username must be between 3 and 20 characters long.' });
      }
      const snapshot = await usersRef.where('username', '==', newUsername).get();
      if (snapshot.docs.some((doc) => doc.id !== userId && !isDeletedAccount(doc.data()))) {
        return res.status(409).json({ success: false, message: 'Username already exists.' });
      }
      await userRef.update({ username: newUsername });
      req.session.user.username = newUsername;
      const saveSession = util.promisify(req.session.save.bind(req.session));
      await saveSession();
      return res.status(200).json({ success: true, message: 'Username updated successfully.' });
    } else if (action === 'updateEmail') {
      const newEmail = typeof body.email === 'string' ? body.email.trim() : '';
      if (!newEmail) {
        return res.status(400).json({ success: false, message: 'Email is required.' });
      }
      if (!/^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(newEmail)) {
        return res.status(400).json({ success: false, message: 'Invalid email format.' });
      }
      const snapshot = await usersRef.where('email', '==', newEmail).get();
      if (snapshot.docs.some((doc) => doc.id !== userId && !isDeletedAccount(doc.data()))) {
        return res.status(409).json({ success: false, message: 'Email already exists.' });
      }
      await userRef.update({ email: newEmail });
      req.session.user.email = newEmail;
      const saveSession = util.promisify(req.session.save.bind(req.session));
      await saveSession();
      return res.status(200).json({ success: true, message: 'Email updated successfully.' });
    } else if (action === 'updatePassword') {
      const oldPassword = body.oldPassword;
      const newPassword = body.newPassword;

      if (typeof newPassword !== 'string' || !newPassword ||
          typeof oldPassword !== 'string' || !oldPassword) {
        return res.status(400).json({ success: false, message: 'Both old and new passwords are required.' });
      }
      if (newPassword === oldPassword) {
        return res.status(400).json({ success: false, message: 'New password must be different from the old password.' });
      }
      if (newPassword.length < 8 || !/[A-Z]/.test(newPassword) || !/[a-z]/.test(newPassword) || !/[0-9]/.test(newPassword)) {
        return res.status(400).json({ success: false, message: 'Password must meet the required criteria.' });
      }

      const passwordMatch = await bcrypt.compare(oldPassword, userSnapshot.data().passwordHash);
      if (!passwordMatch) {
        return res.status(401).json({ success: false, message: 'Old password is incorrect.' });
      }

      const passwordHash = await bcrypt.hash(newPassword, 10);
      await userRef.update({ passwordHash });
      return res.status(200).json({ success: true, message: 'Password updated successfully.' });
    } else {
      return res.status(400).json({ success: false, message: 'Invalid action.' });
    }
  } catch (err) {
    console.error('Error while updating main user info:', err);
    return res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

export async function deleteUserAccount(req, res) {
  try {
    const userId = req.session?.user?.id;
    if (!userId) {
      return res.status(401).json({ success: false, message: 'User is not authenticated.' });
    }

    const password = req.body?.password;
    if (typeof password !== 'string' || !password) {
      return res.status(400).json({ success: false, message: 'Password is required.' });
    }

    const userRef = getUsersCollection().doc(String(userId));
    const userSnapshot = await userRef.get();
    if (!userSnapshot.exists || isDeletedAccount(userSnapshot.data())) {
      return res.status(401).json({ success: false, message: 'User account was not found.' });
    }
    if (!await bcrypt.compare(password, userSnapshot.data().passwordHash)) {
      return res.status(401).json({ success: false, message: 'Password is incorrect.' });
    }

    await userRef.update({
      deletedAt: FieldValue.serverTimestamp(),
      isActive: false,
      passwordHash: FieldValue.delete(),
      verifyCode: FieldValue.delete(),
      verifyExpiresAt: FieldValue.delete(),
      verifyEmailSentAt: FieldValue.delete()
    });

    const tokensRef = getTokensCollection();
    const tokenSnapshot = await tokensRef.where('userId', '==', String(userId)).get();
    await Promise.all(tokenSnapshot.docs.map((tokenDoc) => tokenDoc.ref.delete()));

    const destroySession = util.promisify(req.session.destroy.bind(req.session));
    await destroySession();
    res.clearCookie('connect.sid', { path: '/' });
    res.clearCookie('userToken', { path: '/' });
    connectedUsers.get(String(userId))?.socket.disconnect(true);

    return res.status(200).json({ success: true, message: 'Account deleted successfully.' });
  } catch (err) {
    console.error('Error while deleting user account:', err);
    return res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

export async function updateAbout(req, res) {
  try {
    // Aktualizuje dane profilu i jednocześnie odświeża zawartość sesji.
    const userId = req.session?.user?.id;
    if (!userId) {
      return res.status(401).json({ success: false, message: 'User is not authenticated.' });
    }

    const body = req.body || {};
    const updates = {};
    const sessionUpdates = {};

    if (body.birthday !== undefined) {
      const birthdayValidation = validateBirthday(body.birthday);
      if (!birthdayValidation.valid) {
        return res.status(400).json({ success: false, message: birthdayValidation.message });
      }

      updates.birthday = body.birthday;
      sessionUpdates.birthday = body.birthday;
      sessionUpdates.age = birthdayValidation.age;
    }

    if (body.gender !== undefined) {
      if (!['-', 'Male', 'Female', 'Other'].includes(body.gender)) {
        return res.status(400).json({ success: false, message: 'Invalid gender.' });
      }
      updates.gender = body.gender;
      sessionUpdates.gender = body.gender;
    }

    if (body.country !== undefined) {
      if (typeof body.country !== 'string') {
        return res.status(400).json({ success: false, message: 'Country must be a string.' });
      }
      const country = body.country.trim();
      if (!isEuropeanCountry(country)) {
        return res.status(400).json({ success: false, message: 'Please select a valid European country.' });
      }
      updates.country = country;
      sessionUpdates.country = country;
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ success: false, message: 'At least one profile field is required.' });
    }

    const userRef = getUsersCollection().doc(userId);
    const userSnapshot = await userRef.get();
    if (!userSnapshot.exists || isDeletedAccount(userSnapshot.data())) {
      return res.status(401).json({ success: false, message: 'Couldn\'t find user.' });
    }

    await userRef.update(updates);
    Object.assign(req.session.user, sessionUpdates);
    const saveSession = util.promisify(req.session.save.bind(req.session));
    await saveSession();

    return res.status(200).json({ success: true, message: 'Profile updated successfully.' });
  } catch (err) {
    console.error('Error while updating about user info:', err);
    return res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}
