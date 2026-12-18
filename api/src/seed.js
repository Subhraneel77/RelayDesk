import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { connect, close, sql, transaction } from './db.js';
import { createDirect } from './services/conversations.js';
import { createMessage, updateReceipts, resolveAction } from './services/messages.js';

const profiles = [
  ['Alex Morgan', 'alex@relaydesk.test'],
  ['Jordan Lee', 'jordan@relaydesk.test'],
  ['Sam Rivera', 'sam@relaydesk.test'],
];
const groupId = '20da735c-8883-43c9-92d2-caf123456789';
const clientId = (n) => `163c1fdf-a9df-46aa-84c0-${String(n).padStart(12, '0')}`;

try {
  await connect();
  const hash = await bcrypt.hash('RelayDeskDemo123!', 12);
  const users = [];
  for (const [name, email] of profiles) {
    await sql.query(
      'INSERT INTO users (id,name,email,password_hash) VALUES ($1,$2,$3,$4) ON CONFLICT(email) DO NOTHING',
      [randomUUID(), name, email, hash],
    );
    const {
      rows: [user],
    } = await sql.query('SELECT id,name FROM users WHERE email=$1', [email]);
    users.push(user);
  }
  const [alex, jordan, sam] = users;
  const direct = await createDirect(alex.id, jordan.id);
  await createDirect(alex.id, sam.id);
  await transaction(async (client) => {
    await client.query(
      "INSERT INTO conversations (id,kind,name) VALUES ($1,'group','Product & engineering') ON CONFLICT(id) DO NOTHING",
      [groupId],
    );
    for (const u of users)
      await client.query(
        'INSERT INTO memberships(conversation_id,user_id,role) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
        [groupId, u.id, u.id === alex.id ? 'admin' : 'member'],
      );
  });

  async function send(id, user, n, text, kind = 'text') {
    return createMessage(id, user.id, { clientId: clientId(n), text, kind });
  }
  await send(
    direct,
    jordan,
    1,
    'Hey Alex, let me know when you have a minute to review the release notes.',
  );
  await send(direct, alex, 2, 'Absolutely. I will check them after stand-up.');
  await send(
    groupId,
    jordan,
    3,
    'Morning team! The staging build is ready for the product demo.',
  );
  await send(
    groupId,
    alex,
    4,
    'Great work. Let’s check the onboarding flow and the mobile layout before we share it.',
  );
  const action = await send(
    groupId,
    sam,
    5,
    'Review the onboarding flow on mobile before the demo.',
    'action',
  );
  await send(
    groupId,
    jordan,
    6,
    'I’ve tested the login and registration paths. Both look good.',
  );
  const done = await send(groupId, alex, 7, 'Confirm the staging health checks.', 'action');
  await resolveAction(groupId, done.id, jordan.id);
  const latest = await send(
    groupId,
    alex,
    8,
    'Thanks! I’ll bring the feedback to tomorrow’s stand-up.',
  );
  await updateReceipts(groupId, jordan.id, { ids: [latest.id], state: 'read' });
  await send(groupId, alex, 9, 'Jordan, please review the launch checklist by tomorrow.');
  await send(groupId, jordan, 10, 'I will prepare the release demo by today.');
  await send(groupId, sam, 11, 'We decided to use PostgreSQL for identity and permissions.');
  await send(
    groupId,
    alex,
    12,
    'We agreed to roll out the pilot to the engineering team first.',
  );
  await send(
    groupId,
    sam,
    13,
    'We decided to use a staged rollout instead of releasing to everyone at once.',
  );

  console.log(
    'Demo ready. Sign in with alex@relaydesk.test, jordan@relaydesk.test or sam@relaydesk.test. Password: RelayDeskDemo123!',
  );
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await close();
}
