import { randomInt } from 'node:crypto';
import util from 'node:util';
import bcrypt from 'bcryptjs';
import { FieldValue } from 'firebase-admin/firestore';

import { getTokensCollection, getUsersCollection } from './firebaseController.js';
import { getPagination } from './pagination.js';
import { validateBirthday } from './profileValidation.js';
import { connectedUsers } from '../holders/usersHolder.js';

function isDeletedAccount(user) {
  return Boolean(user.deletedAt);
}

// Refreshes the signed-in user's permission level from Firestore before admin work.
export async function requireModerator(req, res, next) {
  try {
    const userId = req.session?.user?.id;
    if (!userId) {
      return res.status(401).json({ success: false, message: 'User is not authenticated.' });
    }

    const userSnapshot = await getUsersCollection().doc(String(userId)).get();
    if (!userSnapshot.exists || isDeletedAccount(userSnapshot.data())) {
      return res.status(401).json({ success: false, message: 'User account was not found.' });
    }
    const permissions = Number(userSnapshot.data().permissions ?? 0);
    if (![1, 2].includes(permissions)) {
      return res.status(403).json({ success: false, message: 'Moderator access is required.' });
    }

    req.session.user.permissions = permissions;
    req.adminUser = { id: userSnapshot.id, permissions };
    return next();
  } catch (error) {
    console.error('Error checking moderator permissions:', error);
    return res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

// Applies the level-1 target restriction while allowing level 2 to edit anyone.
function canModifyUser(actorPermissions, targetPermissions, isSelf) {
  return actorPermissions === 2 ||
    actorPermissions === 1 && (isSelf || targetPermissions === 0);
}

// Restricts permission-level changes to administrators at level 2.
function canChangePermissions(actorPermissions) {
  return actorPermissions === 2;
}

function generateTemporaryPassword() {
  const lowercase = 'abcdefghijklmnopqrstuvwxyz';
  const uppercase = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const digits = '0123456789';
  const special = '!@#$%^&*()-_=+[]{};:,.?';
  const allCharacters = lowercase + uppercase + digits + special;
  const characters = [
    lowercase[randomInt(lowercase.length)],
    uppercase[randomInt(uppercase.length)],
    digits[randomInt(digits.length)],
    special[randomInt(special.length)]
  ];

  while (characters.length < 10) {
    characters.push(allCharacters[randomInt(allCharacters.length)]);
  }
  for (let index = characters.length - 1; index > 0; index--) {
    const swapIndex = randomInt(index + 1);
    [characters[index], characters[swapIndex]] = [characters[swapIndex], characters[index]];
  }
  return characters.join('');
}

// Returns a paginated list of user profiles without credentials or tokens.
export async function getAdminUsers(req, res) {
  try {
    const { limit, offset } = getPagination(req.query);
    const usersRef = getUsersCollection();
    const query = usersRef.orderBy('createdAt', 'desc');
    const [snapshot, countSnapshot] = await Promise.all([
      query.offset(offset).limit(limit).get(),
      query.count().get()
    ]);

    return res.status(200).json({
      success: true,
      data: snapshot.docs.map((doc) => {
        const user = doc.data();
        const deletedAt = user.deletedAt?.toDate?.() ?? user.deletedAt;
        return {
          id: doc.id,
          username: user.username,
          email: user.email,
          birthday: user.birthday,
          age: user.age,
          gender: user.gender,
          country: user.country,
          permissions: Number(user.permissions ?? 0),
          isActive: Boolean(user.isActive),
          createdAt: user.createdAt,
          deletedAt: deletedAt instanceof Date ? deletedAt.toISOString() : null,
          canModify: canModifyUser(
            req.adminUser.permissions,
            Number(user.permissions ?? 0),
            doc.id === String(req.adminUser.id)
          )
        };
      }),
      pagination: { limit, offset, total: countSnapshot.data().count }
    });
  } catch (error) {
    console.error('Error listing admin users:', error);
    return res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

// Archives an account while preserving its historical profile and linked records.
export async function deleteAdminUser(req, res) {
  try {
    const targetUserId = String(req.params.userId || '').trim();
    if (!targetUserId) {
      return res.status(400).json({ success: false, message: 'User ID is required.' });
    }

    const usersRef = getUsersCollection();
    const targetRef = usersRef.doc(targetUserId);
    const targetSnapshot = await targetRef.get();
    if (!targetSnapshot.exists || isDeletedAccount(targetSnapshot.data())) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }

    const targetUser = targetSnapshot.data();
    const isSelf = targetUserId === String(req.adminUser.id);
    if (!canModifyUser(req.adminUser.permissions, Number(targetUser.permissions ?? 0), isSelf)) {
      return res.status(403).json({ success: false, message: 'You cannot modify this user.' });
    }

    await targetRef.update({
      deletedAt: FieldValue.serverTimestamp(),
      isActive: false,
      passwordHash: FieldValue.delete(),
      verifyCode: FieldValue.delete(),
      verifyExpiresAt: FieldValue.delete(),
      verifyEmailSentAt: FieldValue.delete()
    });

    const tokens = await getTokensCollection().where('userId', '==', targetUserId).get();
    await Promise.all(tokens.docs.map((token) => token.ref.delete()));
    connectedUsers.get(targetUserId)?.socket.disconnect(true);

    if (isSelf) {
      const destroySession = util.promisify(req.session.destroy.bind(req.session));
      await destroySession();
      res.clearCookie('connect.sid', { path: '/' });
      res.clearCookie('userToken', { path: '/' });
    }

    return res.status(200).json({
      success: true,
      message: 'User account archived successfully.',
      deletedSelf: isSelf
    });
  } catch (error) {
    console.error('Error archiving admin user:', error);
    return res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

// Restores an archived account with a new one-time password.
export async function restoreAdminUser(req, res) {
  try {
    const targetUserId = String(req.params.userId || '').trim();
    if (!targetUserId) {
      return res.status(400).json({ success: false, message: 'User ID is required.' });
    }

    const usersRef = getUsersCollection();
    const targetRef = usersRef.doc(targetUserId);
    const targetSnapshot = await targetRef.get();
    if (!targetSnapshot.exists || !isDeletedAccount(targetSnapshot.data())) {
      return res.status(404).json({ success: false, message: 'Archived user not found.' });
    }

    const targetUser = targetSnapshot.data();
    const isSelf = targetUserId === String(req.adminUser.id);
    if (!canModifyUser(req.adminUser.permissions, Number(targetUser.permissions ?? 0), isSelf)) {
      return res.status(403).json({ success: false, message: 'You cannot modify this user.' });
    }

    const [usernameMatches, emailMatches] = await Promise.all([
      usersRef.where('username', '==', targetUser.username).get(),
      usersRef.where('email', '==', targetUser.email).get()
    ]);
    const hasConflictingUsername = usernameMatches.docs.some((doc) =>
      doc.id !== targetUserId && !isDeletedAccount(doc.data())
    );
    const hasConflictingEmail = emailMatches.docs.some((doc) =>
      doc.id !== targetUserId && !isDeletedAccount(doc.data())
    );
    if (hasConflictingUsername || hasConflictingEmail) {
      return res.status(409).json({
        success: false,
        message: 'The username or email is in use. Free the conflicting value before restoring this account.'
      });
    }

    const password = generateTemporaryPassword();
    const passwordHash = await bcrypt.hash(password, 10);
    await targetRef.update({
      deletedAt: FieldValue.delete(),
      isActive: true,
      passwordHash,
      verifyCode: FieldValue.delete(),
      verifyExpiresAt: FieldValue.delete(),
      verifyEmailSentAt: FieldValue.delete()
    });

    return res.status(200).json({
      success: true,
      message: 'User account restored successfully.',
      password
    });
  } catch (error) {
    console.error('Error restoring admin user:', error);
    return res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

// Updates allowed account fields while enforcing the moderator hierarchy.
export async function updateAdminUser(req, res) {
  try {
    const targetUserId = String(req.params.userId || '').trim();
    if (!targetUserId) {
      return res.status(400).json({ success: false, message: 'User ID is required.' });
    }

    const usersRef = getUsersCollection();
    const targetRef = usersRef.doc(targetUserId);
    const targetSnapshot = await targetRef.get();
    if (!targetSnapshot.exists || isDeletedAccount(targetSnapshot.data())) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }

    const targetUser = targetSnapshot.data();
    const targetPermissions = Number(targetUser.permissions ?? 0);
    const isSelf = targetUserId === String(req.adminUser.id);
    if (!canModifyUser(req.adminUser.permissions, targetPermissions, isSelf)) {
      return res.status(403).json({ success: false, message: 'You cannot modify this user.' });
    }
    const updates = {};
    const body = req.body || {};
    if (body.username !== undefined) {
      if (typeof body.username !== 'string' || body.username.trim().length < 3 ||
          body.username.trim().length > 20) {
        return res.status(400).json({ success: false, message: 'Username must be between 3 and 20 characters.' });
      }
      const username = body.username.trim();
      const duplicate = await usersRef.where('username', '==', username).get();
      if (duplicate.docs.some((doc) => doc.id !== targetUserId && !isDeletedAccount(doc.data()))) {
        return res.status(409).json({ success: false, message: 'Username already exists.' });
      }
      updates.username = username;
    }

    if (body.email !== undefined) {
      if (typeof body.email !== 'string' ||
          !/^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(body.email.trim())) {
        return res.status(400).json({ success: false, message: 'Invalid email address.' });
      }
      const email = body.email.trim();
      const duplicate = await usersRef.where('email', '==', email).get();
      if (duplicate.docs.some((doc) => doc.id !== targetUserId && !isDeletedAccount(doc.data()))) {
        return res.status(409).json({ success: false, message: 'Email already exists.' });
      }
      updates.email = email;
    }

    if (body.permissions !== undefined) {
      if (!canChangePermissions(req.adminUser.permissions)) {
        return res.status(403).json({ success: false, message: 'Only level 2 can change permissions.' });
      }
      if (![0, 1, 2].includes(body.permissions)) {
        return res.status(400).json({ success: false, message: 'Permissions must be 0, 1 or 2.' });
      }
      updates.permissions = body.permissions;
    }

    if (body.gender !== undefined) {
      if (!['-', 'Male', 'Female', 'Other'].includes(body.gender)) {
        return res.status(400).json({ success: false, message: 'Invalid gender.' });
      }
      updates.gender = body.gender;
    }
    if (body.country !== undefined) {
      if (typeof body.country !== 'string' || !body.country.trim() ||
          body.country.trim().length > 56) {
        return res.status(400).json({ success: false, message: 'Country must be between 1 and 56 characters.' });
      }
      updates.country = body.country.trim();
    }
    if (body.birthday !== undefined) {
      const birthdayValidation = validateBirthday(body.birthday);
      if (!birthdayValidation.valid) {
        return res.status(400).json({ success: false, message: birthdayValidation.message });
      }
      updates.birthday = body.birthday;
      updates.age = birthdayValidation.age;
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ success: false, message: 'At least one account field is required.' });
    }
    await targetRef.update(updates);

    if (targetUserId === String(req.adminUser.id)) {
      Object.assign(req.session.user, updates);
      const saveSession = util.promisify(req.session.save.bind(req.session));
      await saveSession();
      req.adminUser.permissions = Number(req.session.user.permissions ?? 0);
    }
    return res.status(200).json({ success: true, message: 'User updated successfully.' });
  } catch (error) {
    console.error('Error updating admin user:', error);
    return res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}
