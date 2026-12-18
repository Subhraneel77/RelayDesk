import { Server } from 'socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import { redis } from './db.js';
import { config } from './config.js';
import { verifySession } from './auth.js';
import { membership, memberIds } from './services/conversations.js';
import { createMessage } from './services/messages.js';
import { refreshPresence, removePresence } from './services/presence.js';
import { sendSchema, uuid } from './validation.js';
import { z } from 'zod';

const room = (id) => `user:${id}`;
export async function setupRealtime(server) {
  const io = new Server(server, {
    transports: ['websocket'],
    maxHttpBufferSize: 64 * 1024,
    allowRequest: (req, callback) =>
      callback(null, !req.headers.origin || req.headers.origin === config.origin),
  });
  const pub = redis.duplicate();
  const sub = redis.duplicate();
  for (const connection of [pub, sub])
    connection.on('error', (e) => console.error('Socket Redis:', e.message));
  await Promise.all([pub.connect(), sub.connect()]);
  io.adapter(createAdapter(pub, sub));
  io.use((socket, next) => {
    try {
      socket.user = verifySession(socket.request.headers);
      next();
    } catch {
      next(new Error('Unauthorized'));
    }
  });

  async function notify(conversationId, event, payload) {
    const ids = await memberIds(conversationId);
    if (ids.length) io.to(ids.map(room)).emit(event, payload);
  }

  io.on('connection', (socket) => {
    const userId = socket.user.id;
    socket.join(room(userId));
    let lastTyping = 0;
    let lastSend = 0;
    let active = true;
    const publishPresence = async () => {
      try {
        await refreshPresence(userId, socket.id);
        if (!active) await removePresence(userId, socket.id);
      } catch (e) {
        console.error('Presence:', e.message);
      }
    };
    void publishPresence().then(() => io.emit('presence:changed', { userId }));
    const heartbeat = setInterval(publishPresence, 15000);
    const expiry = setTimeout(
      () => socket.disconnect(true),
      Math.max(0, socket.user.expires * 1000 - Date.now()),
    );

    socket.on('message:send', async (raw, reply) => {
      const ack = typeof reply === 'function' ? reply : () => {};
      try {
        if (Date.now() - lastSend < 100)
          return ack({ ok: false, error: 'Sending too quickly; retry shortly', retryable: true });
        lastSend = Date.now();
        const { conversationId, ...body } = sendSchema.extend({ conversationId: uuid }).parse(raw);
        const message = await createMessage(conversationId, userId, body);
        await notify(conversationId, 'message:new', message);
        ack({ ok: true, message });
      } catch (error) {
        ack({
          ok: false,
          error: error.status ? error.message : 'Unable to send message',
          retryable: !error.status && error.name !== 'ZodError',
        });
      }
    });

    socket.on('typing:set', async (raw) => {
      try {
        if (Date.now() - lastTyping < 400) return;
        lastTyping = Date.now();
        const { conversationId, typing } = z
          .object({ conversationId: uuid, typing: z.boolean() })
          .parse(raw);
        await membership(conversationId, userId);
        const ids = (await memberIds(conversationId)).filter((id) => id !== userId);
        if (ids.length)
          io.to(ids.map(room)).emit('typing:update', { conversationId, userId, typing });
      } catch {
        /* Transient typing signals may be dropped. */
      }
    });

    socket.on('disconnect', async () => {
      active = false;
      clearInterval(heartbeat);
      clearTimeout(expiry);
      try {
        await removePresence(userId, socket.id);
        io.emit('presence:changed', { userId });
      } catch (error) {
        console.error('Presence:', error.message);
      }
    });
  });
  return {
    io,
    notify,
    notifyUsers: (ids, event, data) => {
      if (ids.length) io.to(ids.map(room)).emit(event, data);
    },
    close: async () => {
      await new Promise((resolve) => io.close(resolve));
      await Promise.all([pub.quit(), sub.quit()]);
    },
  };
}
