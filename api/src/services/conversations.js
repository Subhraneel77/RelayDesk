import { randomUUID } from 'node:crypto';
import { sql, transaction } from '../db.js';
import { HttpError } from '../errors.js';

export function directKey(a, b) {
  return [a, b].sort().join(':');
}

export async function membership(conversationId, userId, client = sql) {
  const { rows } = await client.query(
    'SELECT m.role, c.kind, c.name FROM memberships m JOIN conversations c ON c.id=m.conversation_id WHERE m.conversation_id=$1 AND m.user_id=$2',
    [conversationId, userId],
  );
  if (!rows[0]) throw new HttpError(403, 'You are not a member of this conversation');
  return rows[0];
}

export async function memberIds(id) {
  const { rows } = await sql.query('SELECT user_id FROM memberships WHERE conversation_id=$1', [
    id,
  ]);
  return rows.map((row) => row.user_id);
}

export async function details(id, userId) {
  await membership(id, userId);
  const {
    rows: [conversation],
  } = await sql.query('SELECT id, kind, name, created_at FROM conversations WHERE id=$1', [id]);
  const { rows: members } = await sql.query(
    'SELECT u.id, u.name, m.role FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.conversation_id=$1 ORDER BY u.name',
    [id],
  );
  return { ...conversation, members };
}

export async function listConversations(userId) {
  const { rows } = await sql.query(
    `
    SELECT c.id, c.kind, c.name, c.created_at, mine.role,
           COALESCE(json_agg(json_build_object('id',u.id,'name',u.name,'role',m.role) ORDER BY u.name), '[]') AS members
    FROM memberships mine JOIN conversations c ON c.id=mine.conversation_id
    JOIN memberships m ON m.conversation_id=c.id JOIN users u ON u.id=m.user_id
    WHERE mine.user_id=$1 GROUP BY c.id,mine.role ORDER BY c.created_at DESC`,
    [userId],
  );
  return rows;
}

async function ensureUsers(ids, client) {
  const { rowCount } = await client.query('SELECT id FROM users WHERE id=ANY($1::uuid[])', [ids]);
  if (rowCount !== ids.length) throw new HttpError(404, 'One or more users could not be found');
}

export async function createDirect(userId, peerId) {
  if (userId === peerId) throw new HttpError(400, 'Choose another person');
  return transaction(async (client) => {
    await ensureUsers([userId, peerId], client);
    const key = directKey(userId, peerId);
    const {
      rows: [row],
    } = await client.query(
      `
      INSERT INTO conversations (id,kind,direct_key) VALUES ($1,'direct',$2)
      ON CONFLICT(direct_key) DO UPDATE SET direct_key=EXCLUDED.direct_key RETURNING id`,
      [randomUUID(), key],
    );
    await client.query(
      "INSERT INTO memberships(conversation_id,user_id,role) SELECT $1,id,'member' FROM unnest($2::uuid[]) AS u(id) ON CONFLICT DO NOTHING",
      [row.id, [userId, peerId]],
    );
    return row.id;
  });
}

export async function createGroup(userId, { name, memberIds: invited }) {
  const ids = [...new Set([userId, ...invited])];
  if (ids.length < 2) throw new HttpError(400, 'Invite at least one other person');
  return transaction(async (client) => {
    await ensureUsers(ids, client);
    const id = randomUUID();
    await client.query("INSERT INTO conversations (id,kind,name) VALUES ($1,'group',$2)", [
      id,
      name,
    ]);
    for (const uid of ids)
      await client.query(
        'INSERT INTO memberships (conversation_id,user_id,role) VALUES ($1,$2,$3)',
        [id, uid, uid === userId ? 'admin' : 'member'],
      );
    return id;
  });
}

async function asAdmin(id, actor, fn) {
  return transaction(async (client) => {
    await client.query('SELECT id FROM conversations WHERE id=$1 FOR UPDATE', [id]);
    const member = await membership(id, actor, client);
    if (member.kind !== 'group' || member.role !== 'admin')
      throw new HttpError(403, 'Only group admins can manage members');
    return fn(client);
  });
}

export async function changeMember(id, actor, { userId, role }, remove = false) {
  if (userId === actor) throw new HttpError(400, 'You cannot change your own group role');
  return asAdmin(id, actor, async (client) => {
    await ensureUsers([userId], client);
    const existing = await client.query(
      'SELECT role FROM memberships WHERE conversation_id=$1 AND user_id=$2',
      [id, userId],
    );
    if (remove) {
      if (!existing.rowCount) throw new HttpError(404, 'Member not found');
      await client.query('DELETE FROM memberships WHERE conversation_id=$1 AND user_id=$2', [
        id,
        userId,
      ]);
    } else {
      const {
        rows: [count],
      } = await client.query(
        'SELECT count(*)::int AS total FROM memberships WHERE conversation_id=$1',
        [id],
      );
      if (!existing.rowCount && count.total >= 50)
        throw new HttpError(400, 'Groups support up to 50 members');
      await client.query(
        `INSERT INTO memberships(conversation_id,user_id,role) VALUES ($1,$2,$3)
        ON CONFLICT(conversation_id,user_id) DO UPDATE SET role=EXCLUDED.role`,
        [id, userId, role],
      );
    }
  });
}

export async function renameGroup(id, actor, name) {
  return asAdmin(id, actor, (client) =>
    client.query('UPDATE conversations SET name=$2 WHERE id=$1', [id, name]),
  );
}
