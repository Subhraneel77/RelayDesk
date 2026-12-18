import pg from 'pg';
import { MongoClient } from 'mongodb';
import { createClient } from 'redis';
import { config } from './config.js';

export const sql = new pg.Pool({ connectionString: config.postgresUrl });
export const mongo = new MongoClient(config.mongoUrl, { promoteBuffers: true });
export const redis = createClient({ url: config.redisUrl });
redis.on('error', (error) => console.error('Redis:', error.message));
sql.on('error', (error) => console.error('Postgres:', error.message));
export const messages = mongo.db(config.mongoDb).collection('messages');
export const insights = mongo.db(config.mongoDb).collection('insights');

export async function connect() {
  await sql.query('SELECT 1');
  await mongo.connect();
  await redis.connect();
  await messages.createIndex({ conversationId: 1, _id: -1 });
  await messages.createIndex(
    { conversationId: 1, senderId: 1, clientId: 1 },
    { unique: true },
  );
}

export async function transaction(fn) {
  const client = await sql.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function close() {
  await Promise.allSettled([sql.end(), mongo.close(), redis.isOpen && redis.quit()]);
}
