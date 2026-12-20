import test from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { createRescheduleService } from '../src/intelligence/reschedule.js';
import { HttpError } from '../src/errors.js';

// Deterministic store double for failure and race injection. Live Mongo
// semantics and REST authorization are additionally covered in integration.test.
const copy = v => v instanceof ObjectId ? new ObjectId(v.toHexString()) : v instanceof Date ? new Date(v) : Array.isArray(v) ? v.map(copy) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, copy(x)])) : v;
const equal = (a, b) => a instanceof ObjectId || b instanceof ObjectId ? String(a) === String(b) : a instanceof Date || b instanceof Date ? +new Date(a) === +new Date(b) : a === b;
const match = (doc, filter) => Object.entries(filter).every(([k, v]) => {
  const actual = doc[k];
  if (v && typeof v === 'object' && !(v instanceof ObjectId) && !(v instanceof Date)) {
    if ('$in' in v) return v.$in.some(x => equal(x, actual));
    if ('$ne' in v) return Array.isArray(actual) ? !actual.some(x => equal(x, v.$ne)) : !equal(actual, v.$ne);
    if ('$lt' in v) return actual < v.$lt;
  }
  return equal(actual, v);
});
class Store {
  constructor(docs) {
    this.docs = docs.map(copy);
    this.failFinalize = false;
  }
  async findOne(filter) {
    return copy(this.docs.find(d => match(d, filter)) || null);
  }
  find(filter) {
    const rows = this.docs.filter(d => match(d, filter));
    return {
      sort() {
        return this;
      },
      limit() {
        return this;
      },
      toArray: async () => rows.map(copy)
    };
  }
  async findOneAndUpdate(filter, update) {
    if (this.failFinalize && update.$set?.status === 'confirmed' && filter.status === 'applying') {
      this.failFinalize = false;
      throw new Error('injected crash after updating original task');
    }
    const row = this.docs.find(d => match(d, filter));
    if (!row) return null;
    Object.assign(row, copy(update.$set || {}));
    for (const [k, v] of Object.entries(update.$inc || {})) row[k] = (row[k] || 0) + v;
    for (const k of Object.keys(update.$unset || {})) delete row[k];
    for (const [k, v] of Object.entries(update.$addToSet || {})) {
      const a = row[k] || [];
      if (!a.includes(v)) a.push(v);
      row[k] = a;
    }
    for (const [k, v] of Object.entries(update.$push || {})) row[k] = [...(row[k] || []), ...copy(v.$each)].slice(v.$slice);
    return copy(row);
  }
  async updateOne(filter, update) {
    const doc = await this.findOneAndUpdate(filter, update);
    return {
      modifiedCount: doc ? 1 : 0
    };
  }
}
const oldDue = new Date('2026-12-18T23:59:00Z'),
  newDue = '2026-12-21T23:59:00.000Z';
function fixture({
  draft = false
} = {}) {
  const taskId = new ObjectId(),
    changeId = new ObjectId();
  const task = {
    _id: taskId,
    conversationId: 'group',
    kind: 'task',
    status: draft ? 'suggested' : 'confirmed',
    state: draft ? null : 'open',
    sourceMessageId: '1',
    source: {
      id: '1',
      text: 'Prepare the demo by Friday',
      createdAt: new Date('2026-12-18T09:00:00Z')
    },
    title: 'Prepare demo',
    ownerId: 'j',
    dueAt: oldDue,
    revision: 0,
    history: []
  };
  const proposal = {
    _id: changeId,
    conversationId: 'group',
    kind: 'task_change',
    status: 'suggested',
    revision: 0,
    sourceMessageId: '9',
    source: {
      id: '9',
      text: 'Let’s push that to Monday',
      createdAt: new Date('2026-12-18T12:00:00Z')
    },
    history: []
  };
  const collection = new Store([task, proposal]);
  const checkMember = async (id, user) => {
    if (id !== 'group' || user === 'outsider') throw new HttpError(403, 'not a member');
  };
  const svc = createRescheduleService({
    collection,
    checkMember
  });
  const input = {
    targetId: taskId.toHexString(),
    targetRevision: 0,
    dueAt: newDue
  };
  const getTask = () => collection.findOne({
    _id: taskId
  });
  const getProposal = () => collection.findOne({
    _id: changeId
  });
  return {
    svc,
    collection,
    task,
    proposal,
    input,
    getTask,
    getProposal
  };
}
test('approval updates only deadline of the original record and persists source evidence', async () => {
  const f = fixture();
  const result = await f.svc.approve(f.proposal, 'reviewer', f.input);
  const target = await f.getTask();
  assert.equal(result.status, 'confirmed');
  assert.equal(result.targetId, f.input.targetId);
  assert.equal(target._id.toHexString(), f.input.targetId);
  assert.equal(target.dueAt.toISOString(), newDue);
  assert.equal(target.title, 'Prepare demo');
  assert.equal(target.ownerId, 'j');
  assert.equal(target.state, 'open');
  assert.equal(target.revision, 1);
  assert.equal(target.history.length, 1);
  assert.equal(target.history[0].changes.previousDueAt.toISOString(), oldDue.toISOString());
  assert.equal(target.history[0].changes.source.text, f.proposal.source.text);
  assert.equal(f.collection.docs.length, 2);
});
test('draft target stays unconfirmed when rescheduled', async () => {
  const f = fixture({
    draft: true
  });
  await f.svc.approve(f.proposal, 'reviewer', f.input);
  assert.equal((await f.getTask()).status, 'suggested');
});
test('requires a valid target, current revision, membership and changed deadline', async () => {
  const f = fixture();
  await assert.rejects(f.svc.approve(f.proposal, 'reviewer', {
    ...f.input,
    targetId: undefined
  }), e => e.status === 400);
  await assert.rejects(f.svc.approve(f.proposal, 'reviewer', {
    ...f.input,
    targetRevision: 9
  }), e => e.status === 409);
  await assert.rejects(f.svc.approve(f.proposal, 'outsider', f.input), e => e.status === 403);
  await assert.rejects(f.svc.approve(f.proposal, 'reviewer', {
    ...f.input,
    dueAt: oldDue.toISOString()
  }), e => e.status === 400);
  const foreign = new ObjectId();
  f.collection.docs.push({
    ...copy(f.task),
    _id: foreign,
    conversationId: 'another'
  });
  await assert.rejects(f.svc.approve(f.proposal, 'reviewer', {
    ...f.input,
    targetId: foreign.toHexString()
  }), e => e.status === 400);
  const completed = f.collection.docs.find(d => d.kind === 'task' && d.conversationId === 'group');
  completed.state = 'completed';
  await assert.rejects(f.svc.approve(f.proposal, 'reviewer', f.input), e => e.status === 400);
  assert.equal((await f.getProposal()).status, 'suggested');
  assert.equal((await f.getTask()).dueAt.toISOString(), oldDue.toISOString());
});
test('concurrent approvals cannot apply twice', async () => {
  const f = fixture();
  const results = await Promise.allSettled([f.svc.approve(f.proposal, 'reviewer-a', f.input), f.svc.approve(f.proposal, 'reviewer-b', f.input)]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(results.filter(r => r.status === 'rejected' && r.reason.status === 409).length, 1);
  const t = await f.getTask();
  assert.equal(t.revision, 1);
  assert.equal(t.appliedDeadlineChanges.length, 1);
  assert.equal(t.history.length, 1);
});
test('recovers after crash between target mutation and proposal finalization without applying twice', async () => {
  const f = fixture();
  f.collection.failFinalize = true;
  await assert.rejects(f.svc.approve(f.proposal, 'reviewer', f.input), /injected crash/);
  const reserved = await f.getProposal();
  assert.equal(reserved.status, 'applying');
  assert.equal((await f.getTask()).dueAt.toISOString(), newDue);
  f.collection.docs.find(d => d.kind === 'task_change').updatedAt = new Date(Date.now() - 20000);
  let notifications = 0;
  await f.svc.recover(async () => notifications++);
  assert.equal(notifications, 1);
  assert.equal((await f.getProposal()).status, 'confirmed');
  const target = await f.getTask();
  assert.equal(target.revision, 1);
  assert.equal(target.history.length, 1);
  assert.equal(target.appliedDeadlineChanges.length, 1);
});
test('if the task changes after reservation, recover to review instead of overwriting it', async () => {
  const f = fixture();
  const p = f.collection.docs.find(d => d.kind === 'task_change');
  p.status = 'applying';
  p.revision = 1;
  p.approval = {
    actorId: 'reviewer',
    targetId: f.input.targetId,
    targetRevision: 0,
    dueAt: new Date(newDue),
    previousDueAt: oldDue,
    targetTitle: 'Prepare demo'
  };
  const t = f.collection.docs.find(d => d.kind === 'task');
  t.revision = 1;
  t.title = 'User edited title';
  const outcome = await f.svc.finish(copy(p));
  assert.ok(outcome.conflict);
  const proposal = await f.getProposal();
  assert.equal(proposal.status, 'suggested');
  assert.equal(proposal.revision, 2);
  assert.equal((await f.getTask()).title, 'User edited title');
  assert.equal((await f.getTask()).dueAt.toISOString(), oldDue.toISOString());
});
