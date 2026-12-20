import { Router } from 'express';
import { z } from 'zod';
import { uuid, mongoId } from '../validation.js';
import { redis } from '../db.js';
import { HttpError } from '../errors.js';
import { membership } from '../services/conversations.js';
import {
  dashboard,
  pendingCount,
  reminders,
  memory,
  getSource,
  capture,
  review,
  updateTask,
  reviewSchema,
  taskSchema,
} from '../intelligence/service.js';

export function intelligenceRouter({ notify }) {
  const router = Router();
  const base = '/conversations/:id/intelligence';
  const id = (req) => uuid.parse(req.params.id);
  const user = (req) => req.user.id;
  const changed = async (req, res, record) => {
    await notify(id(req), 'intelligence:changed', { conversationId: id(req) });
    res.json({ record });
  };
  router.get('/intelligence/reminders', async (req, res) =>
    res.json({ reminders: await reminders(user(req)) }),
  );
  router.get(base, async (req, res) => res.json(await dashboard(id(req), user(req))));
  router.get(base + '/summary', async (req, res) =>
    res.json({ suggestions: await pendingCount(id(req), user(req)) }),
  );
  router.get(base + '/source/:messageId', async (req, res) =>
    res.json({
      source: await getSource(id(req), user(req), mongoId.parse(req.params.messageId)),
    }),
  );
  router.post(base + '/capture', async (req, res) => {
    const { messageId, kind } = z
      .object({ messageId: mongoId, kind: z.enum(['task', 'decision', 'task_change']) })
      .parse(req.body);
    await changed(req, res, await capture(id(req), user(req), messageId.toLowerCase(), kind));
  });
  router.post(base + '/:recordId/review', async (req, res) =>
    changed(
      req,
      res,
      await review(
        id(req),
        user(req),
        mongoId.parse(req.params.recordId),
        reviewSchema.parse(req.body),
      ),
    ),
  );
  router.patch(base + '/:recordId/task', async (req, res) =>
    changed(
      req,
      res,
      await updateTask(
        id(req),
        user(req),
        mongoId.parse(req.params.recordId),
        taskSchema.parse(req.body),
      ),
    ),
  );
  router.post(base + '/ask', async (req, res) => {
    const { question } = z
      .object({ question: z.string().trim().min(3).max(500) })
      .parse(req.body);
    await membership(id(req), user(req));
    const key = 'intelligence-ask:' + user(req) + ':' + Math.floor(Date.now() / 60000);
    const n = await redis.multi().incr(key).expire(key, 120).exec();
    if (n[0] > 12) throw new HttpError(429, 'Too many memory queries. Try again in a minute.');
    res.json(await memory(id(req), user(req), question));
  });
  return router;
}
