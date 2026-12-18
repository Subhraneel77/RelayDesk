import { ObjectId } from 'mongodb';
import { messages, sql } from '../db.js';
import { HttpError } from '../errors.js';
import { membership } from './conversations.js';

const projection = { 'attachment.data': 0 };

export function publicMessage(doc) {
  const { _id, attachment, intelligence, ...rest } = doc;
  return {
    ...rest,
    id: _id.toHexString(),
    ...(attachment && {
      attachment: {
        name: attachment.name,
        size: attachment.size,
        mime: attachment.mime,
        preview: attachment.preview,
      },
    }),
  };
}

export async function createMessage(conversationId, userId, input) {
  await membership(conversationId, userId);
  const {
    rows: [sender],
  } = await sql.query('SELECT name FROM users WHERE id=$1', [userId]);
  const doc = {
    conversationId,
    senderId: userId,
    senderName: sender.name,
    clientId: input.clientId,
    text: input.text || '',
    kind: input.kind,
    createdAt: new Date(),
    deliveredBy: [],
    readBy: [],
    ...(input.kind === 'action' && { action: { status: 'open' } }),
    ...(input.attachment && { attachment: input.attachment }),
  };
  try {
    const result = await messages.insertOne(doc);
    return publicMessage({ ...doc, _id: result.insertedId });
  } catch (error) {
    if (error.code !== 11000) throw error;
    const existing = await messages.findOne(
      { conversationId, senderId: userId, clientId: input.clientId },
      { projection },
    );
    if (!existing) throw error;
    return publicMessage(existing);
  }
}

export async function history(conversationId, userId, { before, limit }) {
  await membership(conversationId, userId);
  const filter = { conversationId, ...(before && { _id: { $lt: new ObjectId(before) } }) };
  const page = await messages
    .find(filter, { projection })
    .sort({ _id: -1 })
    .limit(limit + 1)
    .toArray();
  const items = page.slice(0, limit);
  return {
    items: items.reverse().map(publicMessage),
    nextCursor: page.length > limit ? items[0]._id.toHexString() : null,
  };
}

export async function latestMessages(ids) {
  if (!ids.length) return new Map();
  const rows = await messages
    .aggregate([
      { $match: { conversationId: { $in: ids } } },
      { $project: projection },
      { $sort: { _id: -1 } },
      { $group: { _id: '$conversationId', last: { $first: '$$ROOT' } } },
    ])
    .toArray();
  return new Map(rows.map((row) => [row._id, publicMessage(row.last)]));
}

export async function openActions(id, userId) {
  await membership(id, userId);
  return (
    await messages
      .find({ conversationId: id, kind: 'action', 'action.status': 'open' }, { projection })
      .sort({ _id: -1 })
      .limit(50)
      .toArray()
  ).map(publicMessage);
}

export async function updateReceipts(id, userId, { ids, state }) {
  await membership(id, userId);
  const filter = {
    conversationId: id,
    _id: { $in: ids.map((i) => new ObjectId(i)) },
    senderId: { $ne: userId },
  };
  const add =
    state === 'read' ? { deliveredBy: userId, readBy: userId } : { deliveredBy: userId };
  // Return only changed messages to avoid receipt feedback loops.
  filter[state === 'read' ? 'readBy' : 'deliveredBy'] = { $ne: userId };
  const pending = await messages.find(filter, { projection: { _id: 1 } }).toArray();
  if (!pending.length) return [];
  await messages.updateMany(filter, { $addToSet: add });
  return (
    await messages
      .find({ conversationId: id, _id: { $in: pending.map((m) => m._id) } }, { projection })
      .toArray()
  ).map(publicMessage);
}

export async function resolveAction(id, messageId, userId) {
  await membership(id, userId);
  const {
    rows: [user],
  } = await sql.query('SELECT name FROM users WHERE id=$1', [userId]);
  const filter = { conversationId: id, _id: new ObjectId(messageId), kind: 'action' };
  const updated = await messages.findOneAndUpdate(
    { ...filter, 'action.status': 'open' },
    {
      $set: {
        action: {
          status: 'resolved',
          resolvedBy: userId,
          resolvedByName: user.name,
          resolvedAt: new Date(),
        },
      },
    },
    { returnDocument: 'after', projection },
  );
  if (updated) return publicMessage(updated);
  const existing = await messages.findOne(filter, { projection });
  if (!existing) throw new HttpError(404, 'Action not found');
  return publicMessage(existing);
}
