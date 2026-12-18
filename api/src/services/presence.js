import { redis } from '../db.js';

const leaseMs = 45000;
const key = (id) => `presence:${id}`;

export async function refreshPresence(userId, socketId) {
  await redis
    .multi()
    .zAdd(key(userId), { score: Date.now() + leaseMs, value: socketId })
    .zRemRangeByScore(key(userId), '-inf', Date.now())
    .pExpire(key(userId), leaseMs + 5000)
    .exec();
}

export async function removePresence(userId, socketId) {
  await redis.zRem(key(userId), socketId);
}

export async function onlineUsers(ids) {
  if (!ids.length) return [];
  const batch = redis.multi();
  ids.forEach((id) => batch.zCount(key(id), Date.now(), '+inf'));
  const counts = await batch.exec();
  return ids.filter((id, i) => Number(counts[i]) > 0);
}
