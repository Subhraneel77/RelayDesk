import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { io } from 'socket.io-client';

const base = process.env.TEST_API_URL || 'http://127.0.0.1:4000';
const second = process.env.TEST_SECOND_API_URL || base;
const password = 'IntegrationTest123!';
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const sockets = [];

async function request(path, { method = 'GET', body, session, status = 200, origin = base } = {}) {
  const isForm = body instanceof FormData;
  const response = await fetch(origin + '/api' + path, {
    method,
    headers: {
      ...(session && { Cookie: session.cookie }),
      ...(body && !isForm && { 'Content-Type': 'application/json' }),
    },
    body: body && !isForm ? JSON.stringify(body) : body,
  });
  assert.equal(
    response.status,
    status,
    `${method} ${path}: ${response.status} (expected ${status})`,
  );
  if (status === 204) return {};
  const data = await response.json();
  return { ...data, cookie: response.headers.get('set-cookie')?.split(';')[0] };
}

async function register(name) {
  const email = `${name.toLowerCase()}-${randomUUID()}@test.invalid`;
  return request('/auth/register', {
    method: 'POST',
    body: { name, email, password },
    status: 201,
  });
}

function event(socket, name, predicate = () => true) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.off(name, listener);
      reject(new Error('Timed out waiting for ' + name));
    }, 8000);
    function listener(data) {
      if (!predicate(data)) return;
      clearTimeout(timeout);
      socket.off(name, listener);
      resolve(data);
    }
    socket.on(name, listener);
  });
}

async function socketFor(session, url = base) {
  const socket = io(url, {
    transports: ['websocket'],
    extraHeaders: { Cookie: session.cookie },
    autoConnect: false,
    reconnection: false,
  });
  sockets.push(socket);
  const ready = event(socket, 'connect');
  socket.connect();
  await ready;
  return socket;
}

test(
  'live chat, deduplication, permissions, receipts, pagination, attachments and actions',
  { timeout: 60000 },
  async (t) => {
    t.after(() => sockets.forEach((s) => s.disconnect()));
    assert.equal((await request('/health')).status, 'ok');
    await request('/conversations', { status: 401 });
    const alex = await register('Alex');
    const jordan = await register('Jordan');
    const outsider = await register('Outsider');
    assert.equal((await request('/auth/me', { session: alex })).user.id, alex.user.id);
    await request('/auth/login', {
      method: 'POST',
      body: { email: alex.user.email, password: 'incorrect123' },
      status: 401,
    });
    const session = await request('/auth/login', {
      method: 'POST',
      body: { email: alex.user.email, password },
    });
    assert.equal(session.user.id, alex.user.id);
    assert.match(session.cookie, /^relay_session=/);

    const a = await socketFor(alex);
    const b = await socketFor(jordan, second);
    let online = false;
    for (let i = 0; i < 15; i++) {
      const snapshot = await request('/presence', {
        session: alex,
        method: 'POST',
        body: { ids: [jordan.user.id] },
      });
      if (snapshot.online.includes(jordan.user.id)) {
        online = true;
        break;
      }
      await pause(150);
    }
    assert.equal(online, true);

    const direct = (
      await request('/conversations/direct', {
        session: alex,
        method: 'POST',
        body: { userId: jordan.user.id },
        status: 201,
      })
    ).conversation;
    const repeated = (
      await request('/conversations/direct', {
        session: jordan,
        method: 'POST',
        body: { userId: alex.user.id },
        status: 201,
      })
    ).conversation;
    assert.equal(direct.id, repeated.id);
    const path = '/conversations/' + direct.id;
    await request(path + '/messages', { session: outsider, status: 403 });

    const clientId = randomUUID();
    const arriving = event(b, 'message:new', (m) => m.clientId === clientId);
    const ack = await a
      .timeout(8000)
      .emitWithAck('message:send', {
        conversationId: direct.id,
        clientId,
        text: 'Live cross-process message',
        kind: 'text',
      });
    assert.equal(ack.ok, true);
    const incoming = await arriving;
    assert.equal(incoming.id, ack.message.id);

    await pause(160);
    const retry = await a
      .timeout(8000)
      .emitWithAck('message:send', {
        conversationId: direct.id,
        clientId,
        text: 'Live cross-process message',
        kind: 'text',
      });
    assert.equal(retry.message.id, incoming.id);
    const history = await request(path + '/messages', { session: alex });
    assert.equal(history.items.length, 1);

    const typing = event(b, 'typing:update', (e) => e.userId === alex.user.id);
    a.emit('typing:set', { conversationId: direct.id, typing: true });
    assert.equal((await typing).typing, true);

    const received = event(
      a,
      'message:updated',
      (m) => m.id === incoming.id && m.readBy.includes(jordan.user.id),
    );
    await request(path + '/receipts', {
      session: jordan,
      method: 'POST',
      body: { ids: [incoming.id], state: 'read' },
    });
    const updated = await received;
    assert.ok(updated.deliveredBy.includes(jordan.user.id));

    for (let i = 0; i < 5; i++)
      await request(path + '/messages', {
        session: alex,
        method: 'POST',
        status: 201,
        body: { clientId: randomUUID(), text: 'Page ' + i },
      });
    const page = await request(path + '/messages?limit=3', { session: alex });
    assert.equal(page.items.length, 3);
    assert.ok(page.nextCursor);
    const older = await request(path + '/messages?limit=3&before=' + page.nextCursor, {
      session: alex,
    });
    assert.equal(older.items.length, 3);
    assert.equal(older.nextCursor, null);
    assert.equal(new Set([...page.items, ...older.items].map((m) => m.id)).size, 6);

    const group = (
      await request('/conversations/group', {
        session: alex,
        method: 'POST',
        body: { name: 'Engineering', memberIds: [jordan.user.id] },
        status: 201,
      })
    ).conversation;
    const gp = '/conversations/' + group.id;
    await request(gp + '/members', {
      session: jordan,
      method: 'PUT',
      body: { userId: outsider.user.id, role: 'admin' },
      status: 403,
    });
    await request(gp + '/members', {
      session: alex,
      method: 'PUT',
      body: { userId: outsider.user.id, role: 'member' },
    });
    assert.ok(
      (await request(gp, { session: outsider })).conversation.members.some(
        (m) => m.id === outsider.user.id,
      ),
    );
    await request(gp + '/members/' + outsider.user.id, {
      session: alex,
      method: 'DELETE',
      status: 204,
    });
    await request(gp + '/messages', { session: outsider, status: 403 });
    await request(gp + '/members', {
      session: alex,
      method: 'PUT',
      body: { userId: alex.user.id, role: 'member' },
      status: 400,
    });

    const action = (
      await request(gp + '/messages', {
        session: alex,
        method: 'POST',
        status: 201,
        body: { clientId: randomUUID(), text: 'Review the build', kind: 'action' },
      })
    ).message;
    assert.equal((await request(gp + '/actions', { session: jordan })).actions[0].id, action.id);
    const resolved = (
      await request(gp + '/actions/' + action.id + '/resolve', { session: jordan, method: 'POST' })
    ).message;
    assert.equal(resolved.action.status, 'resolved');
    assert.equal(resolved.action.resolvedBy, jordan.user.id);
    assert.equal((await request(gp + '/actions', { session: alex })).actions.length, 0);

    const form = new FormData();
    form.append('file', new Blob(['Release notes'], { type: 'text/plain' }), 'notes.txt');
    form.append('clientId', randomUUID());
    form.append('text', 'Attached notes');
    const file = (
      await request(gp + '/files', { session: alex, method: 'POST', body: form, status: 201 })
    ).message;
    assert.equal(file.attachment.name, 'notes.txt');
    assert.equal(file.attachment.data, undefined);
    const href = base + '/api' + gp + '/messages/' + file.id + '/file';
    const download = await fetch(href, { headers: { Cookie: jordan.cookie } });
    assert.equal(download.status, 200);
    assert.equal(await download.text(), 'Release notes');
    assert.match(download.headers.get('content-disposition'), /attachment/);
    assert.equal((await fetch(href, { headers: { Cookie: outsider.cookie } })).status, 403);
  },
);
