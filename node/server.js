import 'dotenv/config';
import http from 'http';
import express from 'express';
import session from 'express-session';
import cors from 'cors';
import path from 'path';
import { Server } from 'socket.io';
import {connectedUsers} from './holders/usersHolder.js';

// Główny serwer HTTP: trasy stron i REST API łączy z logiką kontrolerów.
import { registerServerSocket } from './controllers/socketController.js';

import { 
  getUsersCollection, getMessagesCollection, 
  getLoginDetailsCollection, getTokensCollection,
  getReportsCollection
} from './controllers/firebaseController.js';
import { loginUser, registerUser, userLogout, restoreUserFromToken, verifyUser, resendVerificationEmail, verifyUserToken, updateMain, updateAbout } from './controllers/userController.js';
import { getReportHelper, createReport, getReport, removeReport } from './controllers/reportController.js';

import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, '..', 'public');

const app = express();
app.set('view engine', 'ejs');
app.set('views', publicDir);
app.use(cors({ origin: true, credentials: true }));
app.use(express.json());

// Jedna sesja Express jest współdzielona przez HTTP i połączenia Socket.IO.
const sessionMiddleware = session({
  secret: process.env.SESSION_SECRET || 'not!a&secret',
  resave: false,            // Nie zapisuj sesji ponownie, jeśli nic się w niej nie zmieniło
  saveUninitialized: false, // Nie twórz sesji dla niezalogowanych użytkowników (oszczędność miejsca)
  cookie: { 
    secure: process.env.NODE_ENV === 'production',
    httpOnly: true,       // Chroni przed kradzieżą cookie przez skrypty JS w przeglądarce (XSS)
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
  return { user: { ...DEFAULT_SESSION.user, ...req.session.user } };
}

app.use(express.static(publicDir));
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
app.get('/account', (req, res) => { res.render('account', { ...getSession(req), connectedUsers: connectedUsers.size }); });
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
// REST API kont użytkowników: rejestracja, logowanie i aktualizacja profilu.
app.post('/logout', userLogout);
app.post('/api/user/verifyToken', verifyUserToken);
app.post('/api/user/login', loginUser);
app.post('/api/user/register', registerUser);
app.post('/api/user/verify', verifyUser);
app.post('/api/user/verify/resend', resendVerificationEmail);
app.post('/api/user/update/main', updateMain); // username, email, password
app.post('/api/user/update/about', updateAbout);
// REST API raportów: listy kategorii, zgłoszenia i ich usuwanie.
app.get('/api/report/helper', getReportHelper);
app.post('/api/report/create', createReport);
app.post('/api/report/get', getReport);
app.post('/api/report/remove', removeReport);

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: true, methods: ['GET', 'POST'], credentials: true }
});
io.engine.use(sessionMiddleware);

const socketServerLoop = registerServerSocket(io); 

const IP =  process.env.IP || '0.0.0.0';
const PORT = process.env.PORT || 3000;
server.listen(PORT, IP, () => {
  console.log(`Server listening on port ${PORT} (bind address: ${IP})`);
  socketServerLoop();
});