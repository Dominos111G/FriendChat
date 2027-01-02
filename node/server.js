import 'dotenv/config';
import http from 'http';
import express from 'express';
import session from 'express-session';
import cors from 'cors';
import path from 'path';
import { randomBytes } from 'node:crypto';
import { Server } from 'socket.io';
import {
  connectedUsers, getOnlineVisitorCount, onlineVisitors
} from './holders/usersHolder.js';

// Główny serwer HTTP: trasy stron i REST API łączy z logiką kontrolerów.
import { registerServerSocket } from './controllers/socketController.js';

import { loginUser, registerUser, userLogout, restoreUserFromToken, verifyUser, resendVerificationEmail, verifyUserToken, updateMain, updateAbout, deleteUserAccount, requestPasswordReset, resetPassword, isPasswordResetTokenValid } from './controllers/userController.js';
import {
  getReportHelper, createReport, getReportList, getReport,
  updateReportStatus, removeReport
} from './controllers/reportController.js';
import {
  getChatList, getChatMessages, getMessageList, removeChat, cleanupExpiredRecords
} from './controllers/chatController.js';
import {
  getAdminUsers, requireModerator, updateAdminUser, deleteAdminUser, restoreAdminUser
} from './controllers/adminController.js';
import { europeanCountries } from './controllers/countryOptions.js';

import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, '..', 'public');

const app = express();
app.set('view engine', 'ejs');
app.set('views', publicDir);
app.use(express.json());

function normalizeOrigin(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    return url.origin;
  } catch {
    return null;
  }
}

function getAllowedOrigins() {
  const configured = process.env.ALLOWED_ORIGINS || process.env.APP_URL || '';
  const origins = configured
    .split(',')
    .map(normalizeOrigin)
    .filter(Boolean);

  if (process.env.NODE_ENV !== 'production') {
    origins.push('http://localhost:3000', 'http://127.0.0.1:3000');
  }
  return [...new Set(origins)];
}

const allowedOrigins = getAllowedOrigins();

function isOriginAllowed(origin, requestHost) {
  const normalizedOrigin = normalizeOrigin(origin);
  if (!normalizedOrigin) return false;

  if (allowedOrigins.includes(normalizedOrigin)) return true;

  // Accept the origin when it points to this server's own Host header.
  if (requestHost) {
    try {
      const hostUrl = new URL(`http://${requestHost}`);
      return normalizedOrigin === `http://${hostUrl.host}` ||
        normalizedOrigin === `https://${hostUrl.host}`;
    } catch {
      return false;
    }
  }
  return false;
}

function getRequestOrigin(req) {
  if (typeof req.headers.origin === 'string') return req.headers.origin;
  if (typeof req.headers.referer === 'string') return req.headers.referer;
  return null;
}

app.use(cors((req, callback) => {
  const origin = req.header('Origin');
  if (!origin) {
    return callback(null, { origin: false, credentials: true });
  }
  const allowed = isOriginAllowed(origin, req.headers.host);
  return callback(null, {
    origin: allowed,
    credentials: true
  });
}));

// Reject cross-origin writes even if credentials and a session cookie are present.
app.use((req, res, next) => {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();

  const origin = getRequestOrigin(req);
  if (origin && !isOriginAllowed(origin, req.headers.host)) {
    return res.status(403).json({
      success: false,
      message: 'Cross-origin request blocked.'
    });
  }
  return next();
});

if (process.env.NODE_ENV === 'production' && !process.env.SESSION_SECRET) {
  throw new Error('SESSION_SECRET must be configured in production.');
}

// Jedna sesja Express jest współdzielona przez HTTP i połączenia Socket.IO.
const sessionMiddleware = session({
  secret: process.env.SESSION_SECRET || randomBytes(32).toString('hex'),
  resave: false,            // Nie zapisuj sesji ponownie, jeśli nic się w niej nie zmieniło
  saveUninitialized: false, // Nie twórz sesji dla niezalogowanych użytkowników (oszczędność miejsca)
  cookie: { 
    secure: process.env.NODE_ENV === 'production',
    httpOnly: true,       // Chroni przed kradzieżą cookie przez skrypty JS w przeglądarce (XSS)
    sameSite: 'lax',
    maxAge: 1000 * 60 * 60 * 24 * 7 // Czas życia sesji (np. 7 dni)
  }
});
app.use(sessionMiddleware);

const DEFAULT_SESSION = {
  user: {
    id: 0,
    username: null,
    email: null,
    birthday: null,
    age: null,
    gender: null,
    country: null,
    permissions: 0,
  }
}
function getSession(req) {
  // Zawsze zwraca kompletny obiekt danych użytkownika dla widoków EJS.
  return {
    user: { ...DEFAULT_SESSION.user, ...req.session.user },
    connectedUsers: connectedUsers.size,
    onlineVisitors: getOnlineVisitorCount()
  };
}
// nie pozwala na dostęp do account nie bedąc zalogowanym.
async function requireAuthenticated(req, res, next) {
  try {
    if (!req.session.user?.id) {
      await restoreUserFromToken(req);
    }

    if (!req.session.user?.id) {
      return res.redirect('/login');
    }

    return next();
  } catch (err) {
    console.error('Error while restoring authenticated session:', err);
    return res.status(500).send('Internal server error.');
  }
}

// Protects admin pages and templates from unauthenticated requests.
app.use('/admin', requireModerator);
app.get('/', async (req, res) => {
  try {
    // Próbuje przywrócić zalogowanego użytkownika z tokena zapamiętania.
    if (!req.session.user?.id) {
      await restoreUserFromToken(req);
    }
    return res.render('index', { ...getSession(req), connectedUsers: connectedUsers.size });
  } catch (err) {
    console.error('Error while restoring user session:', err);
    return res.status(500).send('Internal server error.');
  }
});
app.get('/login', (req, res) => { res.render('login', { ...getSession(req), connectedUsers: connectedUsers.size }); });
app.get('/forgot-password', (req, res) => {
  res.render('forgot-password', { ...getSession(req), connectedUsers: connectedUsers.size, resetMode: false });
});
app.get('/reset-password', async (req, res) => {
  try {
    const token = typeof req.query.token === 'string' ? req.query.token : '';
    const tokenValid = await isPasswordResetTokenValid(token);
    return res.render('forgot-password', {
      ...getSession(req),
      connectedUsers: connectedUsers.size,
      resetMode: true,
      tokenValid
    });
  } catch (err) {
    console.error('Error while checking password reset link:', err);
    return res.status(500).send('Internal server error.');
  }
});
app.get('/account', requireAuthenticated, (req, res) => {
  res.render('account', {
    ...getSession(req),
    connectedUsers: connectedUsers.size,
    europeanCountries
  });
});
app.get('/verify-account', (req, res) => { res.render('verify-account', { ...getSession(req), connectedUsers: connectedUsers.size }); });
app.get('/room/chat', (req, res) => { res.render('room/chat', { ...getSession(req), connectedUsers: connectedUsers.size }); });
app.get('/room/video', (req, res) => { res.render('room/video', { ...getSession(req), connectedUsers: connectedUsers.size }); });

app.get('/tou', (req, res) => { res.render('help/terms-of-use', { ...getSession(req), connectedUsers: connectedUsers.size }); });
app.get('/privacy-policy', (req, res) => { res.render('help/privacy-policy', { ...getSession(req), connectedUsers: connectedUsers.size }); });
app.get('/cookie-policy', (req, res) => { res.render('help/cookie-policy', { ...getSession(req), connectedUsers: connectedUsers.size }); });
app.get('/safety-and-health', (req, res) => { res.render('help/safety-and-health', { ...getSession(req), connectedUsers: connectedUsers.size }); });
app.get('/about', (req, res) => { res.render('help/about', { ...getSession(req), connectedUsers: connectedUsers.size }); });
app.get('/contact', (req, res) => { res.render('help/contact', { ...getSession(req), connectedUsers: connectedUsers.size }); });
app.get('/help', (req, res) => { res.render('help/help', { ...getSession(req), connectedUsers: connectedUsers.size }); });
// -----------------------------------------------------------------------------------------------------------------------------
app.get('/admin', (req, res) => { res.render('admin/panel', { ...getSession(req), connectedUsers: connectedUsers.size }); });
app.get('/admin/reports', (req, res) => { res.render('admin/reports', { ...getSession(req), connectedUsers: connectedUsers.size }); });
app.get('/admin/history', (req, res) => { res.render('admin/history', { ...getSession(req), connectedUsers: connectedUsers.size }); });
app.get('/admin/users', (req, res) => { res.render('admin/users', { ...getSession(req), connectedUsers: connectedUsers.size }); });
app.use(express.static(publicDir));
// REST API kont użytkowników: rejestracja, logowanie i aktualizacja profilu.
app.post('/api/presence/heartbeat', (req, res) => {
  const visitorId = req.body?.visitorId;
  if (typeof visitorId !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(visitorId)) {
    return res.status(400).json({ success: false, message: 'A valid visitor ID is required.' });
  }

  onlineVisitors.set(visitorId, Date.now());
  return res.status(200).json({
    success: true,
    connected: connectedUsers.size,
    total: getOnlineVisitorCount()
  });
});
app.post('/logout', userLogout);
app.post('/api/user/verifyToken', verifyUserToken);
app.post('/api/user/login', loginUser);
app.post('/api/user/register', registerUser);
app.post('/api/user/password-reset/request', requestPasswordReset);
app.post('/api/user/password-reset', resetPassword);
app.post('/api/user/verify', verifyUser);
app.post('/api/user/verify/resend', resendVerificationEmail);
app.post('/api/user/update/main', updateMain); // username, email, password
app.post('/api/user/update/about', updateAbout);
app.delete('/api/user/account', deleteUserAccount);
// REST API kont użytkowników i reportowania.
app.get('/api/report/helper', getReportHelper);
app.post('/api/report/create', createReport);

// Administrative APIs are protected and re-check permissions against Firestore.
app.get('/api/admin/chats', requireModerator, getChatList);
app.get('/api/admin/chats/:roomId/messages', requireModerator, getChatMessages);
app.get('/api/admin/messages', requireModerator, getMessageList);
app.delete('/api/admin/chats/:roomId', requireModerator, removeChat);
app.get('/api/admin/reports', requireModerator, getReportList);
app.get('/api/admin/reports/:reportId', requireModerator, getReport);
app.patch('/api/admin/reports/:reportId/status', requireModerator, updateReportStatus);
app.delete('/api/admin/reports/:reportId', requireModerator, removeReport);
app.get('/api/admin/users', requireModerator, getAdminUsers);
app.patch('/api/admin/users/:userId', requireModerator, updateAdminUser);
app.delete('/api/admin/users/:userId', requireModerator, deleteAdminUser);
app.post('/api/admin/users/:userId/restore', requireModerator, restoreAdminUser);

const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: (origin, callback) => {
      callback(null, !origin || allowedOrigins.includes(normalizeOrigin(origin)));
    },
    methods: ['GET', 'POST'],
    credentials: true
  }
});
io.engine.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && !isOriginAllowed(origin, req.headers.host)) {
    res.statusCode = 403;
    res.end('Cross-origin socket connection blocked.');
    return;
  }
  return next();
});
io.use((socket, next) => {
  const origin = socket.handshake.headers.origin;
  if (origin && !isOriginAllowed(origin, socket.handshake.headers.host)) {
    return next(new Error('Cross-origin socket connection blocked.'));
  }
  return next();
});
io.engine.use(sessionMiddleware);

const socketServerLoop = registerServerSocket(io); 

const IP =  process.env.IP || '0.0.0.0';
const PORT = process.env.PORT || 3000;
server.listen(PORT, IP, () => {
  console.log(`Server listening on port ${PORT} (bind address: ${IP})`);
  const runCleanup = () => cleanupExpiredRecords().catch((error) => {
    console.error('Error cleaning expired chat and report records:', error);
  });
  void runCleanup();
  const cleanupTimer = setInterval(runCleanup, 24 * 60 * 60 * 1000);
  cleanupTimer.unref();
  socketServerLoop();
});