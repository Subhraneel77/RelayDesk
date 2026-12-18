import express from 'express';
import helmet from 'helmet';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { config } from './config.js';
import { connect, close, sql, redis, mongo } from './db.js';
import { checkOrigin, requireAuth } from './auth.js';
import { errorHandler } from './errors.js';
import { authRouter } from './routes/auth.js';
import { chatRouter } from './routes/chat.js';
import { setupRealtime } from './realtime.js';
import { initializeIntelligence, startIntelligenceWorker } from './intelligence/service.js';
import { intelligenceRouter } from './routes/intelligence.js';

await connect();
const schema = await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8');
const migration = await sql.connect();
try {
  await migration.query('SELECT pg_advisory_lock(74623015)');
  await migration.query(schema);
} finally {
  await migration.query('SELECT pg_advisory_unlock(74623015)');
  migration.release();
}

const app = express();
const server = createServer(app);
const realtime = await setupRealtime(server);
await initializeIntelligence();
const stopIntelligence = startIntelligenceWorker(realtime.notify);
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(helmet({ crossOriginResourcePolicy: { policy: 'same-origin' } }));
app.use(checkOrigin);
app.use(express.json({ limit: '64kb' }));
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
app.get('/api/health', async (req, res) => {
  try {
    await Promise.all([
      sql.query('SELECT 1'),
      mongo.db(config.mongoDb).command({ ping: 1 }),
      redis.ping(),
    ]);
    res.json({ status: 'ok' });
  } catch {
    res.status(503).json({ status: 'unavailable' });
  }
});
app.use('/api/auth', authRouter);
app.use('/api', requireAuth, intelligenceRouter(realtime), chatRouter(realtime));
app.use('/api', (req, res) => res.status(404).json({ error: 'Endpoint not found' }));
app.use(errorHandler);

server.listen(config.port, '0.0.0.0', () =>
  console.log(`RelayDesk API listening on ${config.port}`),
);
let shuttingDown = false;
async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  stopIntelligence();
  await realtime.close();
  await close();
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
