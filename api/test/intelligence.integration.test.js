import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { io } from 'socket.io-client';

const base = process.env.TEST_API_URL || 'http://127.0.0.1:4000';
const second = process.env.TEST_SECOND_API_URL || base;
async function req(path, { session, method = 'GET', body, status = 200, origin = base } = {}) {
  const res = await fetch(origin + '/api' + path, {
    method,
    headers: {
      ...(session && { Cookie: session.cookie }),
      ...(body && { 'Content-Type': 'application/json' }),
    },
    body: body && JSON.stringify(body),
  });
  const data = res.status === 204 ? {} : await res.json();
  if (status !== null)
    assert.equal(
      res.status,
      status,
      method + ' ' + path + ' ' + JSON.stringify(data).slice(0, 400),
    );
  return {
    ...data,
    statusCode: res.status,
    cookie: res.headers.get('set-cookie')?.split(';')[0],
  };
}
const register = (name) =>
  req('/auth/register', {
    method: 'POST',
    status: 201,
    body: { name, email: randomUUID() + '@test.invalid', password: 'IntegrationTest123!' },
  });
async function waitFor(fn, timeout = 15000) {
  const end = Date.now() + timeout;
  do {
    const result = await fn();
    if (result) return result;
    await new Promise((r) => setTimeout(r, 200));
  } while (Date.now() < end);
  throw new Error('Timed out waiting for intelligence worker');
}
test(
  'live intelligence: suggested tasks, review races, deadlines, decision supersession, grounded memory and isolation',
  { timeout: 60000 },
  async (t) => {
    const [alex, jordan, outsider] = await Promise.all([
      register('Alex Morgan'),
      register('Jordan Lee'),
      register('Outside User'),
    ]);
    const group = (
      await req('/conversations/group', {
        session: alex,
        method: 'POST',
        status: 201,
        body: { name: 'Intelligence integration', memberIds: [jordan.user.id] },
      })
    ).conversation;
    const gp = '/conversations/' + group.id,
      path = gp + '/intelligence';
    const empty = await req(path, { session: alex });
    assert.equal(empty.metrics.suggestions, 0);
    assert.equal(empty.metrics.open, 0);
    await req(path, { session: outsider, status: 403 });
    await req(path + '/ask', {
      session: outsider,
      method: 'POST',
      body: { question: 'What is secret?' },
      status: 403,
    });
    const socket = io(second, {
      transports: ['websocket'],
      extraHeaders: { Cookie: jordan.cookie },
      reconnection: false,
    });
    t.after(() => socket.disconnect());
    await new Promise((resolve, reject) => {
      socket.once('connect', resolve);
      socket.once('connect_error', reject);
    });
    let events = 0;
    socket.on('intelligence:changed', (e) => {
      if (e.conversationId === group.id) events++;
    });
    const send = async (text, clientId = randomUUID(), origin = base) =>
      (
        await req(gp + '/messages', {
          session: alex,
          method: 'POST',
          status: 201,
          origin,
          body: { clientId, text },
        })
      ).message;
    const cid = randomUUID();
    const taskSource = await send(
      'Jordan, please review the confidential launch checklist by tomorrow.',
      cid,
    );
    assert.equal(
      (
        await send(
          'Jordan, please review the confidential launch checklist by tomorrow.',
          cid,
          second,
        )
      ).id,
      taskSource.id,
    );
    const dec1 = await send('We decided to use Redis for the pilot.');
    const dec2 = await send('We decided to use PostgreSQL instead for the pilot.');
    const none = await send('Thanks for the update!');
    const data = await waitFor(async () => {
      const r = await req(path, { session: jordan, origin: second });
      return r.unprocessed === 0 && r.suggestions.length >= 3 ? r : null;
    });
    assert.equal(data.suggestions.length, 3);
    assert.ok(events > 0);
    assert.equal(data.metrics.open, 0);
    assert.equal(
      data.suggestions.filter((r) => r.sourceMessageId === taskSource.id).length,
      1,
    );
    assert.ok(!data.suggestions.some((r) => r.sourceMessageId === none.id));
    const task = data.suggestions.find((r) => r.sourceMessageId === taskSource.id);
    assert.equal(task.ownerId, jordan.user.id);
    assert.ok(task.dueAt);
    assert.equal(
      (await req(path + '/source/' + taskSource.id, { session: jordan })).source.text,
      taskSource.text,
    );
    await req(path + '/source/' + taskSource.id, { session: outsider, status: 403 });
    const review = (r, body, session = alex, origin = base, status = 200) =>
      req(path + '/' + r.id + '/review', {
        session,
        method: 'POST',
        origin,
        status,
        body: { revision: r.revision, action: 'confirm', ...body },
      });
    await review(task, { ownerId: outsider.user.id }, alex, base, 400);
    const dueAt = new Date(Date.now() + 3600000).toISOString();
    const accepted = await Promise.all([
      review(task, { ownerId: jordan.user.id, dueAt }, alex, base, null),
      review(task, { ownerId: jordan.user.id, dueAt }, jordan, second, null),
    ]);
    assert.deepEqual(accepted.map((r) => r.statusCode).sort(), [200, 409]);
    let active = accepted.find((r) => r.record).record;
    assert.equal(active.state, 'open');
    assert.equal(active.history.length, 1);
    assert.equal(
      (await req('/intelligence/reminders', { session: jordan })).reminders[0].id,
      active.id,
    );
    assert.equal(
      (await req('/intelligence/reminders', { session: alex })).reminders.length,
      0,
    );
    assert.equal(
      (await req('/intelligence/reminders', { session: outsider })).reminders.length,
      0,
    );
    const edit = (r, body, session = jordan, status = 200) =>
      req(path + '/' + r.id + '/task', {
        session,
        method: 'PATCH',
        status,
        body: {
          revision: r.revision,
          title: r.title,
          ownerId: r.ownerId,
          dueAt: r.dueAt,
          state: r.state,
          blocker: '',
          ...body,
        },
      });
    await edit(active, { state: 'blocked' }, jordan, 400);
    active = (
      await edit(active, {
        state: 'blocked',
        blocker: 'Awaiting test credentials',
        dueAt: new Date(Date.now() - 60000).toISOString(),
      })
    ).record;
    let board = await req(path, { session: alex, origin: second });
    assert.equal(board.metrics.blocked, 1);
    assert.equal(board.metrics.overdue, 1);
    assert.equal(
      (await req('/intelligence/reminders', { session: jordan })).reminders[0].deadline,
      'overdue',
    );
    await edit(active, { state: 'completed' }, outsider, 403);
    active = (await edit(active, { state: 'completed' })).record;
    assert.equal(active.completedBy, jordan.user.id);
    assert.equal(
      (await req('/intelligence/reminders', { session: jordan })).reminders.length,
      0,
    );
    active = (await edit(active, { state: 'open' })).record;
    assert.equal(active.completedAt, null);
    assert.equal(
      (await req('/intelligence/reminders', { session: jordan })).reminders.length,
      1,
    );
    const d1 = (
      await review(
        data.suggestions.find((r) => r.sourceMessageId === dec1.id),
        {},
      )
    ).record;
    const d2 = (
      await review(
        data.suggestions.find((r) => r.sourceMessageId === dec2.id),
        { supersedesId: d1.id },
      )
    ).record;
    board = await req(path, { session: alex });
    assert.equal(board.metrics.decisions, 1);
    assert.equal(board.decisions.find((r) => r.id === d1.id).superseded, true);
    assert.equal(board.decisions.find((r) => r.id === d2.id).superseded, false);
    const memory = await req(path + '/ask', {
      session: jordan,
      method: 'POST',
      body: { question: 'What is the current decision about the pilot?' },
    });
    assert.equal(memory.sources[0].id, dec2.id);
    assert.ok(!memory.sources.some((s) => s.id === dec1.id));
    assert.match(memory.answer, /PostgreSQL/);
    const notFound = await req(path + '/ask', {
      session: jordan,
      method: 'POST',
      body: { question: 'Unicorn rainbow propulsion?' },
    });
    assert.equal(notFound.sources.length, 0);
    const another = (
      await req('/conversations/direct', {
        session: alex,
        method: 'POST',
        status: 201,
        body: { userId: outsider.user.id },
      })
    ).conversation;
    const ap = '/conversations/' + another.id + '/intelligence';
    await req(ap + '/source/' + taskSource.id, { session: alex, status: 404 });
    await req(ap + '/' + active.id + '/task', {
      session: alex,
      method: 'PATCH',
      status: 404,
      body: {
        title: 'No',
        revision: active.revision,
        state: 'open',
        ownerId: null,
        dueAt: null,
      },
    });
    const capture = await req(path + '/capture', {
      session: jordan,
      method: 'POST',
      body: { messageId: none.id, kind: 'task' },
    });
    assert.equal(capture.record.engine, 'manual');
    const dismissed = await review(capture.record, { action: 'dismiss' });
    assert.equal(dismissed.record.status, 'dismissed');
    const again = await req(path + '/capture', {
      session: alex,
      method: 'POST',
      body: { messageId: none.id, kind: 'task' },
    });
    assert.equal(again.record.id, capture.record.id);
    assert.equal(again.record.status, 'dismissed');
    await req(gp + '/members/' + jordan.user.id, {
      session: alex,
      method: 'DELETE',
      status: 204,
    });
    await req(path, { session: jordan, status: 403 });
    assert.equal(
      (await req('/intelligence/reminders', { session: jordan })).reminders.length,
      0,
    );
    assert.equal((await req(path, { session: alex })).metrics.unassigned, 1);
  },
);

test('live contextual deadline change: six intervening messages, ambiguity, atomic approval and provenance', { timeout: 60000 }, async () => {
  const [alex, jordan, outsider] = await Promise.all([register('Alex Morgan'), register('Jordan Lee'), register('Outside User')]);
  const group = (await req('/conversations/group', {
    session: alex, method: 'POST', status: 201,
    body: { name: 'Contextual deadline integration', memberIds: [jordan.user.id] },
  })).conversation;
  const gp = '/conversations/' + group.id;
  const path = gp + '/intelligence';
  const send = async (text, origin = base) => (await req(gp + '/messages', {
    session: alex, method: 'POST', status: 201, origin,
    body: { clientId: randomUUID(), text },
  })).message;
  const board = () => req(path, { session: jordan, origin: second });
  const findDraft = (sourceId, kind) => waitFor(async () => {
    const b = await board();
    return b.suggestions.find(s => s.sourceMessageId === sourceId && s.kind === kind);
  });
  const review = (r, body, session = alex, origin = base, status = 200) =>
    req(path + '/' + r.id + '/review', { session, method: 'POST', origin, status, body: { revision: r.revision, action: 'confirm', ...body } });

  const original = await send('Jordan, please prepare the investor presentation by Friday.');
  const draft = await findDraft(original.id, 'task');
  const previous = '2098-01-03T23:59:00.000Z';
  const approved = (await review(draft, { ownerId: jordan.user.id, dueAt: previous })).record;
  for (const [i, text] of ['Good morning!', 'The coffee machine works.', 'Thanks!', 'I am online.', 'Okay.', 'Great!'].entries())
    await send(text, i % 2 ? second : base);
  const followup = await send('Let’s push that to Monday', second);
  const change = await findDraft(followup.id, 'task_change');
  assert.equal(change.recommendedTargetId, approved.id);
  assert.equal(change.candidates[0].source.id, original.id);
  assert.equal(change.candidates[0].dueAt, previous);
  assert.ok(change.dueAt);
  let snapshot = await board();
  assert.equal(snapshot.tasks.find(t => t.id === approved.id).dueAt, previous);
  assert.ok(!snapshot.suggestions.some(s => s.sourceMessageId === followup.id && s.kind === 'task'));
  await review(change, { targetId: approved.id, targetRevision: approved.revision, dueAt: change.dueAt }, outsider, base, 403);
  await review(change, { targetId: approved.id, targetRevision: approved.revision + 1, dueAt: change.dueAt }, alex, base, 409);
  const approvals = await Promise.all([
    review(change, { targetId: approved.id, targetRevision: approved.revision, dueAt: change.dueAt }, alex, base, null),
    review(change, { targetId: approved.id, targetRevision: approved.revision, dueAt: change.dueAt }, jordan, second, null),
  ]);
  assert.deepEqual(approvals.map(r => r.statusCode).sort(), [200, 409]);
  snapshot = await board();
  assert.equal(snapshot.tasks.length, 1);
  const changed = snapshot.tasks.find(t => t.id === approved.id);
  assert.equal(changed.dueAt, change.dueAt);
  assert.equal(changed.ownerId, jordan.user.id);
  assert.equal(changed.title, approved.title);
  assert.equal(changed.history.filter(h => h.action === 'deadline rescheduled').length, 1);
  assert.equal(changed.history.find(h => h.action === 'deadline rescheduled').changes.source.id, followup.id);
  assert.equal(changed.history.find(h => h.action === 'deadline rescheduled').changes.previousDueAt, previous);

  // The next vague follow-up has two earlier plausible tasks. The resolver
  // must not choose one solely because it appeared last.
  const secondSource = await send('Jordan, please review the vendor invoice by tomorrow.');
  const secondDraft = await findDraft(secondSource.id, 'task');
  const ambiguousSource = await send('Could we push that to Tuesday instead?');
  const ambiguous = await findDraft(ambiguousSource.id, 'task_change');
  assert.equal(ambiguous.recommendedTargetId, null);
  assert.ok(ambiguous.candidates.some(c => c.id === approved.id));
  assert.ok(ambiguous.candidates.some(c => c.id === secondDraft.id));
  await review(ambiguous, { dueAt: ambiguous.dueAt }, alex, base, 400);
  const chosenDue = ambiguous.dueAt === secondDraft.dueAt ? new Date(+new Date(ambiguous.dueAt)+86400000).toISOString() : ambiguous.dueAt;
  const resolution = await review(ambiguous, {
    targetId: secondDraft.id, targetRevision: secondDraft.revision, dueAt: chosenDue,
  });
  assert.equal(resolution.record.targetId, secondDraft.id);
  const latest = await board();
  const stillDraft = latest.suggestions.find(r => r.id === secondDraft.id);
  assert.ok(stillDraft);
  assert.equal(stillDraft.dueAt, chosenDue);
  assert.equal(stillDraft.status, 'suggested');
  assert.equal(latest.tasks.find(t => t.id === approved.id).dueAt, change.dueAt);
});
