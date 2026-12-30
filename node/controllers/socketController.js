import { randomUUID } from 'node:crypto';
import { verifyMessage } from '../verification/message.js';

import { endChatRecord, saveChatMessage } from './chatController.js';
import { connectedUsers, searchingUsers, connectedPairs } from '../holders/usersHolder.js'

// Dozwolone stany i limity danych przychodzących z połączenia Socket.IO.
const validStatuses = ['Idle', 'Searching', 'Connected'];
const validGenders = ['-', 'Male', 'Female', 'Other'];
const maxAge = 120;
const maxMessageLength = 1000;
const textDisconnectGraceMs = 2 * 60 * 1000;
const pendingLeaveNotifications = new Map();

function getConnectionId(socket) {
  // Zalogowani użytkownicy mają stałe ID; goście są identyfikowani przez socket.
  const userId = socket.request.session?.user?.id;
  return userId ? String(userId) : `socket_${socket.id}`;
}

function getText(value, field, maxLength) {
  if (typeof value !== 'string') {
    return { valid: false, reason: `${field} must be a string.` };
  }

  const text = value.trim();
  if (!text || text.length > maxLength) {
    return { valid: false, reason: `${field} has an invalid length.` };
  }

  return { valid: true, value: text };
}

function validateInfo(data, session) {
  // Waliduje publiczny profil widoczny podczas parowania użytkowników.
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { valid: false, reason: 'Info must be an object.' };
  }

  const nick = getText(data.nick, 'nick', 20);
  const country = getText(data.country, 'country', 56);
  const age = Number(data.age);
  if (!nick.valid || !country.valid) {
    return { valid: false, reason: nick.valid ? country.reason : nick.reason };
  }
  if (!Number.isInteger(age) || age < 18 || age > maxAge) {
    return { valid: false, reason: `age must be an integer between 18 and ${maxAge}.` };
  }
  if (!validGenders.includes(data.gender)) {
    return { valid: false, reason: 'gender is invalid.' };
  }
  if (!verifyMessage(nick.value).valid) {
    return { valid: false, reason: 'nick contains inappropriate content.' };
  }

  return {
    valid: true,
    value: {
      userid: session?.user?.id ?? null,
      nick: nick.value,
      age,
      gender: data.gender,
      country: country.value
    }
  };
}

function getSessionInfo(session, connId) {
  const sessionUser = session?.user;
  if (!sessionUser) {
    return {
      userid: null,
      nick: "Guest_" + connId.slice(7, 13),
      age: null,
      gender: null,
      country: null
     };
  }

  const result = validateInfo({
    nick: sessionUser.username,
    age: sessionUser.age,
    gender: validGenders.includes(sessionUser.gender) ? sessionUser.gender : '-',
    country: typeof sessionUser.country === 'string' && sessionUser.country.trim()
      ? sessionUser.country
      : '-'
  }, session);

  if (!result.valid) {
    console.warn(`Could not load chat profile from session: ${result.reason}`);
    return null;
  }

  return result.value;
}

function getPartnerInfoForViewer(viewer, partner) {
  const isAuthenticated = Boolean(viewer.socket.request.session?.user?.id);
  return {
    partner: isAuthenticated
      ? partner.info
      : partner.info
        ? { nick: partner.info.nick }
        : null,
    detailsHidden: !isAuthenticated
  };
}

function validatePref(data) {
  // Waliduje preferencje wieku, płci i kraju dla zalogowanych użytkowników.
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { valid: false, reason: 'Pref must be an object.' };
  }

  const ageMin = Number(data.ageMin);
  const ageMax = Number(data.ageMax);
  if (!Number.isInteger(ageMin) || !Number.isInteger(ageMax) || ageMin < 18 || ageMin > maxAge-5) {
    return { valid: false, reason: `age must be an integer between 18 and ${maxAge-5}.` };
  }
  if (ageMax < 23 || ageMax > maxAge || (ageMax - ageMin) < 5) {
      return { valid: false, reason: 'age must have at least a 5 years gap between min and max.' };
  }
  if (!validGenders.includes(data.gender)) {
    return { valid: false, reason: 'pref gender is invalid.' };
  }
  if (typeof data.country !== 'string' || data.country.trim().length > 56) {
    return { valid: false, reason: 'pref country is invalid.' };
  }

  return {
    valid: true,
    value: { ageMin, gender: data.gender, country: data.country.trim() || '-' }
  };
}

export function changeUserStatus(socketId, newStatus) {
  // Centralnie zmienia stan i usuwa użytkownika z kolejki wyszukiwania.
  if (!validStatuses.includes(newStatus)) {
    console.error(`Invalid status: ${newStatus}`);
    return;
  }

  const user = connectedUsers.get(socketId);
  if (!user) {
    console.error(`Cannot change status: user ${socketId} is not connected.`);
    return;
  }

  const currentStatus = user.status;
  if (currentStatus === newStatus) { 
    console.log(`Status for socket ${socketId} is already ${newStatus}`);
    return;
  }

  searchingUsers.delete(socketId);

  if (currentStatus === 'Connected' && newStatus !== 'Connected') {
    const partnerId = connectedPairs.get(socketId);
    connectedPairs.delete(socketId);
    if (partnerId !== undefined) {
      connectedPairs.delete(partnerId);
      const partner = connectedUsers.get(partnerId);
      if (partner) {
        partner.status = 'Idle';
        partner.chat = null;
      }
    }
  }

  if (currentStatus === 'Connected' && newStatus !== 'Connected') {
    user.chat = null;
  }

  user.status = newStatus;
  if (newStatus === 'Searching') {
    searchingUsers.set(socketId, user);
  }
}

function tryToPairUsers() {
  // Pętla co sekundę dobiera tekstowo lub wideo pierwszą pasującą parę.
  for (const [socketIdA, userA] of searchingUsers) {
    for (const [socketIdB, userB] of searchingUsers) {
      if (socketIdA === socketIdB) continue;
      if (userA.mode !== userB.mode) continue;
      // ADD LATER: Check if userB matches userA's preferences

      // Connect users
      connectedPairs.set(socketIdA, socketIdB);
      connectedPairs.set(socketIdB, socketIdA);
      const chat = {
        roomId: randomUUID(),
        participantIds: [socketIdA, socketIdB],
        participants: [
          getChatParticipant(socketIdA, userA),
          getChatParticipant(socketIdB, userB)
        ],
        type: userA.mode,
        startedAt: new Date(),
        recordPromise: null
      };
      userA.chat = chat;
      userB.chat = chat;
      changeUserStatus(socketIdA, 'Connected');
      changeUserStatus(socketIdB, 'Connected');
      userA.socket.emit('paired', { ...getPartnerInfoForViewer(userA, userB), roomId: chat.roomId, initiator: true });
      userB.socket.emit('paired', { ...getPartnerInfoForViewer(userB, userA), roomId: chat.roomId, initiator: false });
      console.log(`Paired users: ${socketIdA} and ${socketIdB}`);
      break; // Exit inner loop after pairing
    }
  }
}

// Captures participant identity and connection metadata from the server socket.
function getChatParticipant(connectionId, user) {
  return {
    connectionId,
    userId: connectionId,
    socketId: user.socket.id,
    ip: user.socket.handshake.address || null,
    userAgent: user.socket.handshake.headers['user-agent'] || null
  };
}

function clearPendingLeaveNotification(connectionId) {
  const timer = pendingLeaveNotifications.get(connectionId);
  if (timer) {
    clearTimeout(timer);
    pendingLeaveNotifications.delete(connectionId);
  }
}

function scheduleLeaveNotification(connectionId, partner) {
  clearPendingLeaveNotification(connectionId);
  const timer = setTimeout(() => {
    pendingLeaveNotifications.delete(connectionId);
    if (connectedUsers.get(connectionId) === partner) {
      partner.socket.emit('left');
    }
  }, textDisconnectGraceMs);
  if (typeof timer.unref === 'function') timer.unref();
  pendingLeaveNotifications.set(connectionId, timer);
}

function leaveChat(connectionId, { socketDisconnected = false } = {}) {
  clearPendingLeaveNotification(connectionId);
  // Rozłącza parę i powiadamia partnera o opuszczeniu pokoju.
  const user = connectedUsers.get(connectionId);
  const partnerId = connectedPairs.get(connectionId);
  const chatType = user?.chat?.type;
  if (user?.chat) {
    void endChatRecord(user.chat);
  }
  changeUserStatus(connectionId, 'Idle');

  if (partnerId !== undefined) {
    const partner = connectedUsers.get(partnerId);
    if (partner) {
      if (socketDisconnected && chatType === 'video') {
        partner.socket.emit('partner-unresponsive');
      } else if (socketDisconnected && chatType === 'text') {
        partner.socket.emit('partner-disconnected');
        scheduleLeaveNotification(partnerId, partner);
      } else {
        partner.socket.emit('left');
      }
    }
  }
}

function validVideoDescription(data, type) {
  return Boolean(
    data &&
    typeof data === 'object' &&
    !Array.isArray(data) &&
    data.type === type &&
    typeof data.sdp === 'string' &&
    data.sdp.length > 0 &&
    data.sdp.length <= 100000
  );
}

function validVideoCandidate(data) {
  return Boolean(
    data &&
    typeof data === 'object' &&
    !Array.isArray(data) &&
    typeof data.candidate === 'string' &&
    data.candidate.length <= 4096 &&
    (data.sdpMid === null || typeof data.sdpMid === 'string' && data.sdpMid.length <= 256) &&
    (data.sdpMLineIndex === null || Number.isInteger(data.sdpMLineIndex) && data.sdpMLineIndex >= 0) &&
    (data.usernameFragment === undefined || data.usernameFragment === null ||
      typeof data.usernameFragment === 'string' && data.usernameFragment.length <= 256)
  );
}

export function registerServerSocket(io){
  console.log('Registering server socket...');

  io.use((socket, next) => {
    const connectionId = getConnectionId(socket);
    socket.data.connectionId = connectionId;
    next();
  });

  io.on('connection', (socket) => {
    const connectionId = socket.data.connectionId;
    clearPendingLeaveNotification(connectionId);
    // Zapobiega równoległym sesjom tego samego użytkownika.
    const previousUser = connectedUsers.get(connectionId);
    if (previousUser) {
      leaveChat(connectionId, { socketDisconnected: true });
      connectedUsers.delete(connectionId);
      previousUser.socket.disconnect(true);
      console.log(`Replaced previous socket for connection: ${connectionId}`);
    }

    console.log(`Socket connected: ${connectionId} (transport socket: ${socket.id})`);
    connectedUsers.set(connectionId, {
      socket,
      status: 'Idle',
      mode: 'text',
      info: getSessionInfo(socket.request.session, connectionId),
      pref: null
    });
    socket.emit('connectionId', connectionId);

    socket.on('setUserData', (data, callback) => {
      const respond = typeof callback === 'function' ? callback : () => {};
      const user = connectedUsers.get(connectionId);
      if (!user) {
        return respond({ success: false, message: 'User is no longer connected.' });
      }
      const isAuthenticated = Boolean(socket.request.session?.user?.id);
      if (isAuthenticated) {
        user.info = getSessionInfo(socket.request.session, connectionId);
      } else if (data?.info !== undefined) {
        const infoResult = validateInfo(data.info, socket.request.session);
        if (!infoResult.valid) {
          return respond({ success: false, message: infoResult.reason });
        }
        user.info = infoResult.value;
      }
      user.pref = null;

      if (isAuthenticated && data?.pref !== undefined && data.pref !== null) {
        const prefResult = validatePref(data?.pref);
        if (!prefResult.valid) {
          console.log(`Invalid preferences for user ${connectionId}: ${prefResult.reason}`);
          return respond({ success: false, message: prefResult.reason });
        }
        user.pref = prefResult.value;
      }

      return respond({ success: true, data: { info: user.info, pref: user.pref } });
    });

    socket.on('disconnect', () => {
      console.log(`Socket disconnected: ${connectionId}`);
      const user = connectedUsers.get(connectionId);
      if (user?.socket !== socket) return;
      leaveChat(connectionId, { socketDisconnected: true });
      connectedUsers.delete(connectionId);
    });

    socket.on('start', () => {
      const user = connectedUsers.get(connectionId);
      if (user) user.mode = 'text';
      const newStatus = connectedUsers.get(connectionId)?.status === 'Searching' ? 'Idle' : 'Searching';
      changeUserStatus(connectionId, newStatus);
      console.log(`Użytkownik ${connectionId} zmienił status na: ${newStatus}`);
    });
    socket.on('startVideo', (data, callback) => {
      const respond = typeof callback === 'function' ? callback : () => {};
      if (!data || typeof data !== 'object' || Array.isArray(data) ||
          data.camera !== true || data.microphone !== true) {
        return respond({
          success: false,
          message: 'Camera and microphone access are required to search for a video chat.'
        });
      }

      const user = connectedUsers.get(connectionId);
      if (!user) {
        return respond({ success: false, message: 'User is no longer connected.' });
      }
      if (user.status === 'Connected') {
        return respond({ success: false, message: 'Leave the current chat before starting a new video search.' });
      }

      user.mode = 'video';
      if (user.status !== 'Searching') {
        changeUserStatus(connectionId, 'Searching');
        console.log(`Użytkownik ${connectionId} rozpoczął wyszukiwanie rozmowy wideo`);
      }
      return respond({ success: true });
    });
    socket.on('message', async (data, callback) => {
      const respond = typeof callback === 'function' ? callback : () => {};
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        return respond({ success: false, message: 'Invalid message data.' });
      }

      if (typeof data.message !== 'string' || data.message.length > maxMessageLength) {
        return respond({ success: false, message: `Message must be a string up to ${maxMessageLength} characters.` });
      }

      const verification = verifyMessage(data.message);
      if (!verification.valid) {
        return respond({ success: false, message: verification.reason });
      }

      const partnerId = connectedPairs.get(connectionId);
      const partner = partnerId !== undefined ? connectedUsers.get(partnerId) : null;
      const user = connectedUsers.get(connectionId);
      if (!partner || !user || user.status !== 'Connected' || partner.status !== 'Connected') {
        return respond({ success: false, message: 'You are not connected to a chat partner.' });
      }

      const chat = user.chat;
      if (!chat) {
        return respond({ success: false, message: 'Chat room is no longer available.' });
      }

      let savedMessage;
      try {
        savedMessage = await saveChatMessage(chat, {
          userId: connectionId,
          socketId: socket.id,
          ip: socket.handshake.address || null,
          userAgent: socket.handshake.headers['user-agent'] || null
        }, verification.message);
      } catch (error) {
        console.error(`Could not save chat ${chat.roomId}:`, error);
        return respond({ success: false, message: 'Could not save chat. Please try again.' });
      }

      partner.socket.emit('message', {
        sender: 'partner',
        message: verification.message,
        messageId: savedMessage.messageId,
        sequence: savedMessage.sequence
      });

      console.log(`Wiadomość wysłana przez ${connectionId}`);
      return respond({
        success: true,
        message: verification.message,
        messageId: savedMessage.messageId,
        sequence: savedMessage.sequence
      });
    });

    socket.on('leave', () => {
      leaveChat(connectionId);
      console.log(`Użytkownik ${connectionId} opuścił pokój`);
    });

    const relayVideoSignal = (eventName, data, isValid, callback) => {
      const respond = typeof callback === 'function' ? callback : () => {};
      if (!isValid(data)) {
        return respond({ success: false, message: 'Invalid video signal.' });
      }

      const user = connectedUsers.get(connectionId);
      const partnerId = connectedPairs.get(connectionId);
      const partner = partnerId !== undefined ? connectedUsers.get(partnerId) : null;
      if (!user || user.mode !== 'video' || user.status !== 'Connected' ||
          !partner || partner.mode !== 'video' || partner.status !== 'Connected') {
        return respond({ success: false, message: 'You are not connected to a video chat partner.' });
      }

      partner.socket.emit(eventName, data);
      return respond({ success: true });
    };

    socket.on('video:offer', (data, callback) => {
      relayVideoSignal('video:offer', data, value => validVideoDescription(value, 'offer'), callback);
    });
    socket.on('video:answer', (data, callback) => {
      relayVideoSignal('video:answer', data, value => validVideoDescription(value, 'answer'), callback);
    });
    socket.on('video:candidate', (data, callback) => {
      relayVideoSignal('video:candidate', data, validVideoCandidate, callback);
    });
  });

  return async function socketServerLoop() {
    console.log('Starting socket server loop...');
    const delay = ms => new Promise(res => setTimeout(res, ms));
    let lastKnownLength = 0;
    while (true) {
      const currentLength = connectedUsers.size;
      if (lastKnownLength !== currentLength) { console.log('Connected users:', currentLength); lastKnownLength = currentLength; }
      if (currentLength > 0) {
        tryToPairUsers();
      }
      await delay(1000);
    }
  };
}
