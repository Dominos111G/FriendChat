import { FieldValue } from 'firebase-admin/firestore';

import { getChatsCollection, getFirestoreDb, getReportsCollection } from './firebaseController.js';
import { ensureChatRecord } from './chatController.js';
import { getPagination } from './pagination.js';
import { connectedUsers } from '../holders/usersHolder.js';

const reportTypes = [
  'Spam & Suspicious Links',
  'Hate Speech',
  'Verbal Abuse',
  'Self-Harm Encouragement',
  'Advertisement',
  'Inappropriate Video Content',
  'Child Sexual Abuse Material',
  'Offensive Username',
  'Underage User',
  'Other'
];
const reportStatuses = ['open', 'in_review', 'resolved', 'dismissed'];

// Validates the selected type and optional user-provided details.
function validateReportInput(input) {
  const body = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  if (typeof body.type !== 'string' || !reportTypes.includes(body.type)) {
    return { valid: false, message: 'Select a valid report type.' };
  }
  if (body.customType !== undefined && typeof body.customType !== 'string') {
    return { valid: false, message: 'Custom type must be a string.' };
  }
  if (body.comment !== undefined && typeof body.comment !== 'string') {
    return { valid: false, message: 'Comment must be a string.' };
  }

  const customType = typeof body.customType === 'string' ? body.customType.trim() : '';
  if (body.type === 'Other' && !customType) {
    return { valid: false, message: 'Enter a custom report type.' };
  }
  if (customType.length > 100) {
    return { valid: false, message: 'Custom type must be at most 100 characters.' };
  }

  const comment = typeof body.comment === 'string' ? body.comment.trim() : '';
  if (comment.length > 2000) {
    return { valid: false, message: 'Comment must be at most 2000 characters.' };
  }
  return {
    valid: true,
    value: {
      type: body.type,
      customType: body.type === 'Other' ? customType : '',
      comment
    }
  };
}

// Creates a report using server-verified chat participants.
export async function createReportRecord(chat, reporterConnectionId, input) {
  const validation = validateReportInput(input);
  if (!validation.valid) {
    return { status: 400, message: validation.message };
  }
  if (!chat || !chat.roomId || !Array.isArray(chat.participants)) {
    return { status: 404, message: 'Active chat was not found.' };
  }

  const reporter = chat.participants.find((participant) =>
    participant.connectionId === reporterConnectionId
  );
  const target = chat.participants.find((participant) =>
    participant.connectionId !== reporterConnectionId
  );
  if (!reporter || !target || reporter.userId === target.userId) {
    return { status: 403, message: 'You cannot report this chat participant.' };
  }

  await ensureChatRecord(chat);
  const chatRef = getChatsCollection().doc(chat.roomId);
  const reportRef = getReportsCollection().doc();
  const result = await getFirestoreDb().runTransaction(async (transaction) => {
    const chatSnapshot = await transaction.get(chatRef);
    if (!chatSnapshot.exists || chatSnapshot.data().state !== 'active') {
      return { status: 400, message: 'The chat is no longer active.' };
    }

    transaction.create(reportRef, {
      reporterUserId: reporter.userId,
      targetUserId: target.userId,
      roomId: chat.roomId,
      type: validation.value.type,
      customType: validation.value.customType || null,
      comment: validation.value.comment || null,
      status: 'open',
      moderatorUserId: null,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
      closedAt: null
    });
    return { status: 201, message: 'Report submitted successfully.' };
  });
  return result;
}

// Returns supported report types.
export function getReportHelper(req, res) {
  return res.status(200).json({
    types: reportTypes,
    reasons: reportTypes,
    reportedObjectTypes: ['chat', 'message', 'user']
  });
}

// Creates a report for an active connection in its current server-tracked room.
export async function createReport(req, res) {
  try {
    const reporterConnectionId = String(req.body?.reporterConnectionId || '');
    const reporterSocketId = String(req.body?.reporterSocketId || '');
    const user = connectedUsers.get(reporterConnectionId);
    if (!user || user.socket.id !== reporterSocketId) {
      return res.status(401).json({ success: false, message: 'Active chat connection was not found.' });
    }

    const sessionUserId = req.session?.user?.id;
    if (sessionUserId
      ? reporterConnectionId !== String(sessionUserId)
      : reporterConnectionId !== `socket_${reporterSocketId}`) {
      return res.status(403).json({ success: false, message: 'You cannot report from this connection.' });
    }

    const chat = user.chat;
    if (!chat || chat.roomId !== req.body?.roomId) {
      return res.status(400).json({ success: false, message: 'You are not in the specified active chat.' });
    }

    const result = await createReportRecord(
      chat,
      reporterConnectionId,
      req.body
    );
    return res.status(result.status).json({
      success: result.status === 201,
      message: result.message
    });
  } catch (error) {
    console.error('Error creating report:', error);
    return res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

// Returns a paginated, newest-first report list with an optional status filter.
export async function getReportList(req, res) {
  try {
    const { limit, offset } = getPagination(req.query);
    const status = typeof req.query.status === 'string' ? req.query.status : '';
    if (status && !reportStatuses.includes(status)) {
      return res.status(400).json({ success: false, message: 'Invalid report status.' });
    }

    let query = getReportsCollection();
    if (status) query = query.where('status', '==', status);
    query = query.orderBy('createdAt', 'desc');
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
    console.error('Error listing reports:', error);
    return res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

// Returns the details of one report by its route parameter.
export async function getReport(req, res) {
  try {
    const reportId = String(req.params.reportId || '').trim();
    if (!reportId) {
      return res.status(400).json({ success: false, message: 'Report ID is required.' });
    }
    const reportSnapshot = await getReportsCollection().doc(reportId).get();
    if (!reportSnapshot.exists) {
      return res.status(404).json({ success: false, message: 'Report not found.' });
    }
    return res.status(200).json({
      success: true,
      data: { id: reportSnapshot.id, ...reportSnapshot.data() }
    });
  } catch (error) {
    console.error('Error reading report:', error);
    return res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

// Updates a report status and records the moderator and closure timestamp.
export async function updateReportStatus(req, res) {
  try {
    const reportId = String(req.params.reportId || '').trim();
    const status = req.body?.status;
    if (!reportStatuses.includes(status)) {
      return res.status(400).json({ success: false, message: 'Invalid report status.' });
    }
    const reportRef = getReportsCollection().doc(reportId);
    const reportSnapshot = await reportRef.get();
    if (!reportSnapshot.exists) {
      return res.status(404).json({ success: false, message: 'Report not found.' });
    }
    const isClosed = status === 'resolved' || status === 'dismissed';
    await reportRef.update({
      status,
      moderatorUserId: String(req.session.user.id),
      updatedAt: FieldValue.serverTimestamp(),
      closedAt: isClosed ? FieldValue.serverTimestamp() : null
    });
    return res.status(200).json({ success: true, message: 'Report status updated.' });
  } catch (error) {
    console.error('Error updating report status:', error);
    return res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

// Deletes one report selected by its route parameter.
export async function removeReport(req, res) {
  try {
    const reportId = String(req.params.reportId || '').trim();
    if (!reportId) {
      return res.status(400).json({ success: false, message: 'Report ID is required.' });
    }
    const reportRef = getReportsCollection().doc(reportId);
    const reportSnapshot = await reportRef.get();
    if (!reportSnapshot.exists) {
      return res.status(404).json({ success: false, message: 'Report not found.' });
    }
    await reportRef.delete();
    return res.status(200).json({ success: true, message: 'Report deleted successfully.' });
  } catch (error) {
    console.error('Error deleting report:', error);
    return res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}
