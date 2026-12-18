import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { ObjectId } from 'mongodb';
import { sql, redis, messages } from '../db.js';
import { HttpError } from '../errors.js';
import {
  createDirect,
  createGroup,
  listConversations,
  details,
  memberIds,
  membership,
  changeMember,
  renameGroup,
} from '../services/conversations.js';
import {
  createMessage,
  history,
  latestMessages,
  updateReceipts,
  openActions,
  resolveAction,
} from '../services/messages.js';
import { makeAttachment, maxFileSize } from '../services/files.js';
import { onlineUsers } from '../services/presence.js';
import {
  uuid,
  mongoId,
  groupSchema,
  sendSchema,
  receiptSchema,
  memberSchema,
  pageSchema,
} from '../validation.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: maxFileSize, files: 1, fields: 2, fieldSize: 10000, parts: 3 },
});

export function chatRouter(realtime) {
  const router = Router();
  const { notify, notifyUsers } = realtime;
  const conversationId = (req) => uuid.parse(req.params.id);
  const userId = (req) => req.user.id;
  router.get('/users', async (req, res) => {
    const q = z.string().trim().max(60).default('').parse(req.query.q).toLowerCase();
    const cacheKey = `directory:${q}`;
    let entries;
    const cached = await redis.get(cacheKey);
    if (cached) entries = JSON.parse(cached);
    else {
      const { rows } = await sql.query(
        "SELECT id,name FROM users WHERE strpos(lower(name),$1)>0 OR $1='' ORDER BY name,id LIMIT 100",
        [q],
      );
      entries = rows;
      if (q) await redis.set(cacheKey, JSON.stringify(entries), { EX: 15 });
    }
    res.json({ users: entries.filter((u) => u.id !== userId(req)) });
  });

  router.post('/presence', async (req, res) => {
    const ids = z.object({ ids: z.array(uuid).max(500) }).parse(req.body).ids;
    res.json({ online: await onlineUsers(ids) });
  });

  router.get('/conversations', async (req, res) => {
    const conversations = await listConversations(userId(req));
    const latest = await latestMessages(conversations.map((c) => c.id));
    res.json({
      conversations: conversations.map((c) => ({ ...c, latest: latest.get(c.id) || null })),
    });
  });

  router.post('/conversations/direct', async (req, res) => {
    const peer = z.object({ userId: uuid }).parse(req.body).userId;
    const id = await createDirect(userId(req), peer);
    await notify(id, 'conversation:changed', { conversationId: id });
    res.status(201).json({ conversation: await details(id, userId(req)) });
  });

  router.post('/conversations/group', async (req, res) => {
    const id = await createGroup(userId(req), groupSchema.parse(req.body));
    await notify(id, 'conversation:changed', { conversationId: id });
    res.status(201).json({ conversation: await details(id, userId(req)) });
  });

  router.get('/conversations/:id', async (req, res) => {
    res.json({ conversation: await details(conversationId(req), userId(req)) });
  });

  router.patch('/conversations/:id', async (req, res) => {
    const id = conversationId(req);
    const { name } = groupSchema.pick({ name: true }).parse(req.body);
    await renameGroup(id, userId(req), name);
    await notify(id, 'conversation:changed', { conversationId: id });
    res.json({ conversation: await details(id, userId(req)) });
  });

  router.put('/conversations/:id/members', async (req, res) => {
    const id = conversationId(req);
    await changeMember(id, userId(req), memberSchema.parse(req.body));
    await notify(id, 'conversation:changed', { conversationId: id });
    res.json({ conversation: await details(id, userId(req)) });
  });

  router.delete('/conversations/:id/members/:userId', async (req, res) => {
    const id = conversationId(req);
    const removed = uuid.parse(req.params.userId);
    await changeMember(id, userId(req), { userId: removed }, true);
    notifyUsers([removed], 'conversation:changed', { conversationId: id });
    await notify(id, 'conversation:changed', { conversationId: id });
    res.status(204).end();
  });

  router.get('/conversations/:id/messages', async (req, res) => {
    res.json(await history(conversationId(req), userId(req), pageSchema.parse(req.query)));
  });

  router.post('/conversations/:id/messages', async (req, res) => {
    const id = conversationId(req);
    const message = await createMessage(id, userId(req), sendSchema.parse(req.body));
    await notify(id, 'message:new', message);
    res.status(201).json({ message });
  });

  router.post(
    '/conversations/:id/files',
    async (req, res, next) => {
      await membership(conversationId(req), userId(req));
      next();
    },
    upload.single('file'),
    async (req, res) => {
      const id = conversationId(req);
      const { clientId, text } = z
        .object({ clientId: uuid, text: z.string().trim().max(4000).default('') })
        .parse(req.body);
      const message = await createMessage(id, userId(req), {
        clientId,
        text,
        kind: 'file',
        attachment: makeAttachment(req.file),
      });
      await notify(id, 'message:new', message);
      res.status(201).json({ message });
    },
  );

  router.get('/conversations/:id/messages/:messageId/file', async (req, res) => {
    const id = conversationId(req);
    await membership(id, userId(req));
    const messageId = mongoId.parse(req.params.messageId);
    const result = await messages.findOne(
      { conversationId: id, _id: new ObjectId(messageId), kind: 'file' },
      { projection: { attachment: 1 } },
    );
    if (!result?.attachment) throw new HttpError(404, 'File not found');
    const { name, data, mime, preview } = result.attachment;
    if (req.query.inline === '1' && preview) res.type(mime);
    else res.attachment(name).type('application/octet-stream');
    res
      .set('Cache-Control', 'private, no-store')
      .send(Buffer.isBuffer(data) ? data : Buffer.from(data.buffer));
  });

  router.post('/conversations/:id/receipts', async (req, res) => {
    const id = conversationId(req);
    const changed = await updateReceipts(id, userId(req), receiptSchema.parse(req.body));
    for (const message of changed) await notify(id, 'message:updated', message);
    res.json({ updated: changed.length });
  });

  router.get('/conversations/:id/actions', async (req, res) => {
    res.json({ actions: await openActions(conversationId(req), userId(req)) });
  });

  router.post('/conversations/:id/actions/:messageId/resolve', async (req, res) => {
    const id = conversationId(req);
    const message = await resolveAction(id, mongoId.parse(req.params.messageId), userId(req));
    await notify(id, 'message:updated', message);
    res.json({ message });
  });
  return router;
}
