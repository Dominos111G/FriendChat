import { FieldValue } from 'firebase-admin/firestore';

import {
  getChatsCollection, getFirestoreDb, getReportsCollection, getUsersCollection
} from './firebaseController.js';
import { getPagination } from './pagination.js';

const retentionMonths = 12;

async function hasRecentlyDeletedAccount(userIds, cutoff, accountCache) {
  const ids = [...new Set(userIds.filter((id) =>
    typeof id === 'string' && id && !id.startsWith('socket_')
  ))];
  const users = await Promise.all(ids.map((id) => {
    if (!accountCache.has(id)) {
      accountCache.set(id, getUsersCollection().doc(id).get());
    }
    return accountCache.get(id);
  }));
  return users.some((userSnapshot) => {
    if (!userSnapshot.exists) return false;
    const deletedAt = userSnapshot.data().deletedAt;
    if (!deletedAt) return false;
    const deletedDate = deletedAt.toDate?.() ?? deletedAt;
    const deletedTime = new Date(deletedDate).getTime();
    return Number.isFinite(deletedTime) && deletedTime > cutoff.getTime();
  });
}

// Saves the server-verified room participants once, before its first message or report.
export async function ensureChatRecord(chat) {
  if (!chat.recordPromise) {
    const chatRef = getChatsCollection().doc(chat.roomId);
    chat.recordPromise = chatRef.create({
      roomId: chat.roomId,
      participantIds: chat.participantIds,
      participants: chat.participants,
      type: chat.type,
      state: 'active',
      sequence: 0,
      startedAt: chat.startedAt || FieldValue.serverTimestamp(),
      createdAt: chat.startedAt || FieldValue.serverTimestamp(),
      endedAt: null,
      lastMessageAt: null
    }).catch(async (error) => {
      if (error.code === 6 || error.code === 'already-exists') {
        return;
      }
      chat.recordPromise = null;
      throw error;
    });
  }
  await chat.recordPromise;
}

// Writes a message and advances its room sequence in the same transaction.
export async function saveChatMessage(chat, sender, content) {
  await ensureChatRecord(chat);
  const chatRef = getChatsCollection().doc(chat.roomId);
  const messageRef = chatRef.collection('messages').doc();
  const messageData = await getFirestoreDb().runTransaction(async (transaction) => {
    const chatSnapshot = await transaction.get(chatRef);
    if (!chatSnapshot.exists || chatSnapshot.data().state !== 'active') {
      throw new Error('Chat room is no longer active.');
    }

    const sequence = Number(chatSnapshot.data().sequence || 0) + 1;
    const data = {
      messageId: messageRef.id,
      roomId: chat.roomId,
      content,
      senderUserId: sender.userId,
      senderSocketId: sender.socketId,
      sentAt: FieldValue.serverTimestamp(),
      sequence,
      ip: sender.ip,
      userAgent: sender.userAgent
    };
    transaction.create(messageRef, data);
    transaction.update(chatRef, {
      sequence,
      lastMessageAt: FieldValue.serverTimestamp()
    });
    return { ...data, messageId: messageRef.id, sequence };
  });

  return messageData;
}

// Marks a persisted room ended and starts its 12-month retention period.
export async function endChatRecord(chat) {
  if (!chat) return;
  try {
    await ensureChatRecord(chat);
    const chatRef = getChatsCollection().doc(chat.roomId);
    await getFirestoreDb().runTransaction(async (transaction) => {
      const snapshot = await transaction.get(chatRef);
      if (snapshot.exists && snapshot.data().state === 'active') {
        transaction.update(chatRef, {
          state: 'ended',
          endedAt: FieldValue.serverTimestamp()
        });
      }
    });
  } catch (error) {
    console.error(`Could not mark chat ${chat.roomId} as ended:`, error);
  }
}

// Returns a paginated, newest-first list of recorded rooms.
const allowVideo = false;
export async function getChatList(req, res) {
  try {
    const { limit, offset } = getPagination(req.query);
    const chatsRef = getChatsCollection();
    let query;
    if (allowVideo) {
      query = chatsRef.orderBy('startedAt', 'desc');
    } else {
      query = chatsRef
        .where('type', '!=', 'video')
        .orderBy('type')
        .orderBy('startedAt', 'desc');
    }
    const [snapshot, countSnapshot] = await Promise.all([
      query.offset(offset).limit(limit).get(),
      query.count().get()
    ]);
    return res.status(200).json({
      success: true,
      data: snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() })),
      pagination: { limit, offset, total: countSnapshot.data().count }
    });
  } catch (error) {
    console.error('Error listing chats:', error);
    return res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

// Returns messages for one room in their persisted sequence order.
export async function getChatMessages(req, res) {
  try {
    const roomId = String(req.params.roomId || '').trim();
    if (!roomId) {
      return res.status(400).json({ success: false, message: 'Room ID is required.' });
    }
    const { limit, offset } = getPagination(req.query);
    const chatRef = getChatsCollection().doc(roomId);
    const chatSnapshot = await chatRef.get();
    if (!chatSnapshot.exists) {
      return res.status(404).json({ success: false, message: 'Chat not found.' });
    }

    const query = chatRef.collection('messages').orderBy('sequence', 'asc');
    const [snapshot, countSnapshot] = await Promise.all([
      query.offset(offset).limit(limit).get(),
      query.count().get()
    ]);
    return res.status(200).json({
      success: true,
      room: { id: chatSnapshot.id, ...chatSnapshot.data() },
      data: snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() })),
      pagination: { limit, offset, total: countSnapshot.data().count }
    });
  } catch (error) {
    console.error('Error listing chat messages:', error);
    return res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

// Returns a paginated message list, optionally limited to a single room.
export async function getMessageList(req, res) {
  try {
    const { limit, offset } = getPagination(req.query);
    let query = getFirestoreDb().collectionGroup('messages');
    const roomId = typeof req.query.roomId === 'string' ? req.query.roomId.trim() : '';
    if (roomId) query = query.where('roomId', '==', roomId);
    query = query.orderBy('sentAt', 'desc');

    const [snapshot, countSnapshot] = await Promise.all([
      query.offset(offset).limit(limit).get(),
      query.count().get()
    ]);
    return res.status(200).json({
      success: true,
      data: snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() })),
      pagination: { limit, offset, total: countSnapshot.data().count }
    });
  } catch (error) {
    console.error('Error listing messages:', error);
    return res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

// Deletes a room together with every message in its subcollection.
export async function removeChat(req, res) {
  try {
    const roomId = String(req.params.roomId || '').trim();
    if (!roomId) {
      return res.status(400).json({ success: false, message: 'Room ID is required.' });
    }
    const chatRef = getChatsCollection().doc(roomId);
    const chatSnapshot = await chatRef.get();
    if (!chatSnapshot.exists) {
      return res.status(404).json({ success: false, message: 'Chat not found.' });
    }
    await getFirestoreDb().recursiveDelete(chatRef);
    return res.status(200).json({ success: true, message: 'Chat deleted successfully.' });
  } catch (error) {
    console.error('Error deleting chat:', error);
    return res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

// Deletes ended chats and closed reports older than the configured retention period.
export async function cleanupExpiredRecords() {
  const cutoff = new Date();
  cutoff.setUTCMonth(cutoff.getUTCMonth() - retentionMonths);
  const accountCache = new Map();

  let lastChatDoc = null;
  while (true) {
    let query = getChatsCollection().where('endedAt', '<=', cutoff).limit(100);
    if (lastChatDoc) query = query.startAfter(lastChatDoc);
    const expiredChats = await query.get();
    if (expiredChats.empty) break;
    for (const chatDoc of expiredChats.docs) {
      const chat = chatDoc.data();
      const hasArchivedParticipant = await hasRecentlyDeletedAccount(
        chat.participantIds || [],
        cutoff,
        accountCache
      );
      if (chat.state === 'ended' && !hasArchivedParticipant) {
        await getFirestoreDb().recursiveDelete(chatDoc.ref);
      }
    }
    lastChatDoc = expiredChats.docs[expiredChats.docs.length - 1];
  }

  let lastReportDoc = null;
  while (true) {
    let query = getReportsCollection().where('closedAt', '<=', cutoff).limit(100);
    if (lastReportDoc) query = query.startAfter(lastReportDoc);
    const expiredReports = await query.get();
    if (expiredReports.empty) break;
    for (const reportDoc of expiredReports.docs) {
      const report = reportDoc.data();
      const hasArchivedParticipant = await hasRecentlyDeletedAccount(
        [report.reporterUserId, report.targetUserId].filter(Boolean),
        cutoff,
        accountCache
      );
      if (['resolved', 'dismissed'].includes(report.status) && !hasArchivedParticipant) {
        await reportDoc.ref.delete();
      }
    }
    lastReportDoc = expiredReports.docs[expiredReports.docs.length - 1];
  }
}
