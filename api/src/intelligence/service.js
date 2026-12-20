import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import { messages, insights, sql } from '../db.js';
import { HttpError } from '../errors.js';
import { membership, details } from '../services/conversations.js';
import { makeProvider } from './provider.js';
import { classifyDeadline, queryDateRange, rankEvidence } from './language.js';
import { createRescheduleService, isEligibleTarget } from './reschedule.js';
import { contextualSuggestion, rankTaskCandidates, detectScheduleChange } from './context.js';

const projection = {
  _id: 1,
  conversationId: 1,
  text: 1,
  senderId: 1,
  senderName: 1,
  createdAt: 1,
  kind: 1,
  action: 1,
};
const publicRecord = ({ _id, ...rest }) => ({ ...rest, id: _id.toHexString() });
const source = (m) => ({
  id: m._id.toHexString(),
  text: m.text,
  senderName: m.senderName,
  createdAt: m.createdAt,
  kind: m.kind,
});
const mode = process.env.AI_PROVIDER || 'local';
if (!['local', 'ollama'].includes(mode))
  throw new Error('AI_PROVIDER must be local or ollama');
const provider = makeProvider({
  mode,
  url: process.env.OLLAMA_URL,
  model: process.env.OLLAMA_MODEL,
});
const unfinished = ['open', 'in_progress', 'blocked'];
const reschedule = createRescheduleService({collection:insights,checkMember:membership});
const taskStatus = z.enum([...unfinished, 'completed']);
const dueSchema = z.string().datetime({ offset: true }).nullable();
const ownerSchema = z.string().uuid().nullable();
export const reviewSchema = z.object({
  revision: z.number().int().nonnegative(),
  action: z.enum(['confirm', 'dismiss']),
  title: z.string().trim().min(1).max(240).optional(),
  ownerId: ownerSchema.optional(),
  dueAt: dueSchema.optional(),
  targetId: z.string().regex(/^[a-f0-9]{24}$/).optional(),
  targetRevision: z.number().int().nonnegative().optional(),
  supersedesId: z
    .string()
    .regex(/^[a-f0-9]{24}$/)
    .nullable()
    .optional(),
});
export const taskSchema = z
  .object({
    revision: z.number().int().nonnegative(),
    title: z.string().trim().min(1).max(240),
    ownerId: ownerSchema,
    dueAt: dueSchema,
    state: taskStatus,
    blocker: z.string().trim().max(500).default(''),
  })
  .refine(
    (v) => v.state !== 'blocked' || v.blocker.length > 0,
    'Explain what is blocking this task',
  );

export async function initializeIntelligence() {
  await insights.createIndex(
    { conversationId: 1, sourceMessageId: 1, kind: 1 },
    { unique: true },
  );
  await insights.createIndex({ conversationId: 1, status: 1, kind: 1, createdAt: -1 });
  await insights.createIndex({ ownerId: 1, status: 1, kind: 1, state: 1, dueAt: 1 });
  await insights.createIndex({kind:1,status:1,updatedAt:1});
  await insights.createIndex(
    { conversationId: 1, supersedesId: 1 },
    {
      unique: true,
      partialFilterExpression: {
        kind: 'decision',
        status: 'confirmed',
        supersedesId: { $type: 'string' },
      },
    },
  );
  await messages.createIndex({conversationId:1,createdAt:-1,_id:-1});
  await messages.createIndex({
    kind: 1,
    'intelligence.done': 1,
    'intelligence.leaseUntil': 1,
    createdAt: 1,
    _id: 1,
  });
}

async function insertSuggestion(message, s, engine) {
  const filter = {
    conversationId: message.conversationId,
    sourceMessageId: message._id.toHexString(),
    kind: s.kind,
  };
  try {
    await insights.updateOne(
      filter,
      {
        $setOnInsert: {
          ...filter,
          title: s.title,
          ownerId: s.ownerId || null,
          dueAt: s.dueAt ? new Date(s.dueAt) : null,
          reason: s.reason,
          engine,
          status: 'suggested',
          revision: 0,
          source: source(message),
          createdAt: new Date(),
          updatedAt: new Date(),
          history: [],
          ...(s.kind==='task_change'&&{
            changeType:'deadline',recommendedTargetId:s.recommendedTargetId||null,
            resolution:s.resolution,candidates:s.candidates||[],
            modelTargetId:s.modelTargetId||null,modelEvidenceIds:s.modelEvidenceIds||[],
          }),
        },
      },
      { upsert: true },
    );
  } catch (e) {
    if (e.code !== 11000) throw e;
  }
}

// Gather the preceding conversation and durable task candidates. For proposals,
// wait for earlier text messages to be processed so a draft cannot be missed
// merely because another API replica held its lease.
async function conversationContext(message,{waitForScan=true}={}) {
  const priorFilter={
    conversationId:message.conversationId,
    $or:[{createdAt:{$lt:message.createdAt}},{createdAt:message.createdAt,_id:{$lt:message._id}}],
  };
  const rows=await messages.find(priorFilter,{projection:{...projection,intelligence:1}})
    .sort({createdAt:-1,_id:-1}).limit(40).toArray();
  if(waitForScan&&rows.some(r=>r.kind==='text'&&r.intelligence?.done!==true))return null;
  const records=await insights.find({
    conversationId:message.conversationId,kind:'task',
    'source.createdAt':{$lte:message.createdAt},
    $or:[{status:'suggested'},{status:'confirmed',state:{$in:unfinished}}],
  },{projection:{title:1,revision:1,status:1,state:1,ownerId:1,dueAt:1,source:1}})
    .sort({updatedAt:-1}).limit(100).toArray();
  return {recentMessages:rows.reverse().map(source),tasks:records.map(publicRecord)};
}

// Across multiple API replicas, an atomic lease claims each message. A crash can be retried;
// the unique source/kind index prevents duplicate drafts, including after a lost lease.
export function startIntelligenceWorker(notify) {
  let stopped = false,
    busy = false;
  async function tick() {
    if (stopped || busy) return;
    busy = true;
    try {
      await reschedule.recover(notify);
      for (let i = 0; i < (mode === 'ollama' ? 1 : 30) && !stopped; i++) {
        const now = new Date(),
          lease = randomUUID();
        const message = await messages.findOneAndUpdate(
          {
            kind: 'text',
            'intelligence.done': { $ne: true },
            $or: [
              { 'intelligence.leaseUntil': { $exists: false } },
              { 'intelligence.leaseUntil': { $lt: now } },
            ],
          },
          {
            $set: {
              'intelligence.leaseUntil': new Date(+now + 180000),
              'intelligence.lease': lease,
            },
          },
          { sort: { createdAt:1,_id:1 }, returnDocument: 'after', projection },
        );
        if (!message) break;
        try {
          const context=await conversationContext(message);
          if(!context){
            await messages.updateOne({_id:message._id,'intelligence.lease':lease},
              {$unset:{'intelligence.lease':1,'intelligence.leaseUntil':1}});
            break;
          }
          context.recentMessages=context.recentMessages.map(m=>({...m,text:m.text||''}));
          const { rows: members } = await sql.query(
            'SELECT u.id,u.name FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.conversation_id=$1',
            [message.conversationId],
          );
          const result = await provider.extract(
            { ...source(message), senderId: message.senderId },
            members,
            context,
          );
          for (const s of result.suggestions)
            await insertSuggestion(message, s, result.engine);
          await messages.updateOne(
            { _id: message._id, 'intelligence.lease': lease },
            {
              $set: {
                'intelligence.done': true,
                'intelligence.engine': result.engine,
                'intelligence.degraded': result.degraded,
              },
              $unset: { 'intelligence.lease': 1, 'intelligence.leaseUntil': 1 },
            },
          );
          if (result.suggestions.length)
            await notify(message.conversationId, 'intelligence:changed', {
              conversationId: message.conversationId,
            });
        } catch (e) {
          console.error('Intelligence processing failed:', e.message);
          // Keep the lease until expiry to avoid a tight retry loop.
        }
      }
    } catch (e) {
      if (!stopped) console.error('Intelligence worker:', e.message);
    } finally {
      busy = false;
    }
  }
  const timer = setInterval(tick, 1000);
  timer.unref();
  void tick();
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}

export async function getSource(id, userId, messageId) {
  await membership(id, userId);
  const message = await messages.findOne(
    { _id: new ObjectId(messageId), conversationId: id },
    { projection },
  );
  if (!message) throw new HttpError(404, 'Source message not found');
  return source(message);
}

export async function capture(id, userId, messageId, kind) {
  await membership(id, userId);
  const message = await messages.findOne(
    { _id: new ObjectId(messageId), conversationId: id, kind: 'text' },
    { projection },
  );
  if (!message) throw new HttpError(404, 'Text message not found');
  if(kind==='task_change'){
    const context=await conversationContext(message,{waitForScan:false});
    const {rows:members}=await sql.query('SELECT u.id,u.name FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.conversation_id=$1',[id]);
    context.memberNames=members.map(m=>m.name);
    const current={...source(message),senderId:message.senderId};
    const ranking=rankTaskCandidates(current,context);
    const proposal=contextualSuggestion(current,context)||{
      kind:'task_change',title:'Possible task deadline change',changeType:'deadline',
      dueAt:detectScheduleChange(current)?.dueAt||null,reason:'Manually captured deadline change; choose the original task and deadline.',
      ...ranking,resolution:ranking.recommendedTargetId?'suggested_match':ranking.candidates.length?'ambiguous':'unresolved',
    };
    await insertSuggestion(message,proposal,'manual');
    return publicRecord(await insights.findOne({conversationId:id,sourceMessageId:messageId,kind}));
  }
  await insertSuggestion(
    message,
    {
      kind,
      title: message.text.slice(0, 240),
      reason: 'Manually captured from a chat message.',
    },
    'manual',
  );
  return publicRecord(
    await insights.findOne({ conversationId: id, sourceMessageId: messageId, kind }),
  );
}

function actorEntry(userId, action, changes) {
  return { actorId: userId, action, at: new Date(), changes };
}
async function ownerCheck(id, ownerId) {
  if (ownerId) {
    try {
      await membership(id, ownerId);
    } catch (e) {
      if (e.status === 403) throw new HttpError(400, 'Choose an existing conversation member');
      throw e;
    }
  }
}
function recordFilter(id, recordId) {
  return { conversationId: id, _id: new ObjectId(recordId) };
}
async function currentRecord(id, userId, recordId, revision) {
  await membership(id, userId);
  const r = await insights.findOne(recordFilter(id, recordId));
  if (!r) throw new HttpError(404, 'Work record not found');
  if (r.revision !== revision)
    throw new HttpError(409, 'This record changed. Refresh and try again.');
  return r;
}
async function changeRecord(r, set, entry) {
  try {
    const changed = await insights.findOneAndUpdate(
      { _id: r._id, conversationId: r.conversationId, revision: r.revision },
      {
        $set: { ...set, updatedAt: new Date() },
        $inc: { revision: 1 },
        $push: { history: { $each: [entry], $slice: -50 } },
      },
      { returnDocument: 'after' },
    );
    if (!changed) throw new HttpError(409, 'This record changed. Refresh and try again.');
    return publicRecord(changed);
  } catch (e) {
    if (e.code === 11000)
      throw new HttpError(
        409,
        'That decision has already been superseded. Refresh and try again.',
      );
    throw e;
  }
}
export async function review(id, userId, recordId, input) {
  const r = await currentRecord(id, userId, recordId, input.revision);
  if (r.status !== 'suggested')
    throw new HttpError(409, 'This suggestion has already been reviewed.');
  if (input.action === 'dismiss')
    return changeRecord(r, { status: 'dismissed' }, actorEntry(userId, 'dismissed', {}));
  if(r.kind==='task_change')return reschedule.approve(r,userId,input);
  const title = input.title || r.title;
  const set = { status: 'confirmed', title, confirmedAt: new Date(), confirmedBy: userId };
  if (r.kind === 'task') {
    const ownerId = input.ownerId === undefined ? r.ownerId : input.ownerId;
    await ownerCheck(id, ownerId);
    const dueAt =
      input.dueAt === undefined ? r.dueAt : input.dueAt ? new Date(input.dueAt) : null;
    Object.assign(set, { ownerId, dueAt, state: 'open', blocker: '' });
  } else {
    const supersedesId = input.supersedesId || null;
    if (supersedesId) {
      const prior = await insights.findOne({
        ...recordFilter(id, supersedesId),
        kind: 'decision',
        status: 'confirmed',
      });
      if (!prior) throw new HttpError(400, 'Select a confirmed decision in this conversation');
      if (
        await insights.findOne({
          conversationId: id,
          kind: 'decision',
          status: 'confirmed',
          supersedesId,
        })
      )
        throw new HttpError(409, 'That decision has already been superseded');
    }
    Object.assign(set, { ownerId: null, dueAt: null, supersedesId });
  }
  return changeRecord(r, set, actorEntry(userId, 'confirmed', set));
}
export async function updateTask(id, userId, recordId, input) {
  const r = await currentRecord(id, userId, recordId, input.revision);
  if (r.kind !== 'task' || r.status !== 'confirmed')
    throw new HttpError(409, 'Confirm the task first');
  await ownerCheck(id, input.ownerId);
  const set = {
    title: input.title,
    ownerId: input.ownerId,
    dueAt: input.dueAt ? new Date(input.dueAt) : null,
    state: input.state,
    blocker: input.state === 'blocked' ? input.blocker : '',
    completedAt: input.state === 'completed' ? r.completedAt || new Date() : null,
    completedBy: input.state === 'completed' ? r.completedBy || userId : null,
  };
  return changeRecord(r, set, actorEntry(userId, 'task updated', set));
}

export async function pendingCount(id, userId) {
  await membership(id, userId);
  return insights.countDocuments({ conversationId: id, status: 'suggested' });
}

export async function dashboard(id, userId) {
  const conversation = await details(id, userId);
  const now = new Date(),
    soon = new Date(+now + 86400000);
  const active = {
    conversationId: id,
    status: 'confirmed',
    kind: 'task',
    state: { $in: unfinished },
  };
  const [suggestions, tasks, decisions, links, stats, legacy, unprocessed, lastProcessed] =
    await Promise.all([
      insights
        .find({ conversationId: id, status: 'suggested' })
        .sort({ createdAt: -1 })
        .limit(100)
        .toArray(),
      insights
        .aggregate([
          { $match: { conversationId: id, status: 'confirmed', kind: 'task' } },
          {
            $addFields: { sortCompleted: { $cond: [{ $eq: ['$state', 'completed'] }, 1, 0] } },
          },
          { $sort: { sortCompleted: 1, updatedAt: -1 } },
          { $limit: 150 },
          { $unset: 'sortCompleted' },
        ])
        .toArray(),
      insights
        .find({ conversationId: id, status: 'confirmed', kind: 'decision' })
        .sort({ confirmedAt: -1 })
        .limit(100)
        .toArray(),
      insights
        .find(
          {
            conversationId: id,
            status: 'confirmed',
            kind: 'decision',
            supersedesId: { $type: 'string' },
          },
          { projection: { supersedesId: 1 } },
        )
        .toArray(),
      insights
        .aggregate([
          { $match: { conversationId: id } },
          {
            $facet: {
              suggestions: [{ $match: { status: 'suggested' } }, { $count: 'n' }],
              states: [
                { $match: { status: 'confirmed', kind: 'task' } },
                { $group: { _id: '$state', n: { $sum: 1 } } },
              ],
              overdue: [
                { $match: { ...active, dueAt: { $type: 'date', $lt: now } } },
                { $count: 'n' },
              ],
              dueSoon: [
                { $match: { ...active, dueAt: { $gte: now, $lte: soon } } },
                { $count: 'n' },
              ],
              unassigned: [
                {
                  $match: {
                    ...active,
                    $or: [
                      { ownerId: null },
                      { ownerId: { $nin: conversation.members.map((m) => m.id) } },
                    ],
                  },
                },
                { $count: 'n' },
              ],
              decisions: [
                { $match: { status: 'confirmed', kind: 'decision' } },
                { $count: 'n' },
              ],
            },
          },
        ])
        .next(),
      messages
        .aggregate([
          { $match: { conversationId: id, kind: 'action' } },
          { $group: { _id: '$action.status', n: { $sum: 1 } } },
        ])
        .toArray(),
      messages.countDocuments({
        conversationId: id,
        kind: 'text',
        'intelligence.done': { $ne: true },
      }),
      messages
        .find(
          { conversationId: id, kind: 'text', 'intelligence.done': true },
          { projection: { intelligence: 1 } },
        )
        .sort({ _id: -1 })
        .limit(1)
        .next(),
    ]);
  // The stored candidate evidence remains immutable; current task snapshots
  // are separately hydrated so reviewers see edits/confirmations since scanning.
  const proposalIds=[...new Set(suggestions.filter(r=>r.kind==='task_change').flatMap(r=>(r.candidates||[]).map(c=>c.id)))];
  const liveCandidates=proposalIds.length?await insights.find({
    conversationId:id,kind:'task',_id:{$in:proposalIds.map(v=>new ObjectId(v))},
  }).toArray():[];
  const byId=new Map(liveCandidates.map(t=>[t._id.toHexString(),t]));
  const publicSuggestions=suggestions.map(r=>{
    if(r.kind!=='task_change')return publicRecord(r);
    return {...publicRecord(r),candidates:(r.candidates||[]).map(c=>{
      const live=byId.get(c.id);
      if(!isEligibleTarget(live,r))return {...c,unavailable:true};
      return {...c,originalDueAt:c.dueAt,originalRevision:c.revision,title:live.title,
        dueAt:live.dueAt||null,revision:live.revision,status:live.status,state:live.state||null,
        ownerId:live.ownerId||null,unavailable:false};
    })};
  });
  const count = (k) => stats[k]?.[0]?.n || 0;
  const states = Object.fromEntries(stats.states.map((s) => [s._id, s.n]));
  const superseded = new Set(links.map((l) => l.supersedesId));
  return {
    provider: {
      configured: provider.configured,
      model: provider.model,
      lastEngine: lastProcessed?.intelligence?.engine || null,
      degraded: lastProcessed?.intelligence?.degraded || false,
    },
    unprocessed,
    metrics: {
      suggestions: count('suggestions'),
      open: states.open || 0,
      inProgress: states.in_progress || 0,
      blocked: states.blocked || 0,
      completed: states.completed || 0,
      overdue: count('overdue'),
      dueSoon: count('dueSoon'),
      unassigned: count('unassigned'),
      decisions: count('decisions') - superseded.size,
      legacyOpen: legacy.find((s) => s._id === 'open')?.n || 0,
      legacyResolved: legacy.find((s) => s._id === 'resolved')?.n || 0,
    },
    suggestions: publicSuggestions,
    tasks: tasks.map((r) => ({
      ...publicRecord(r),
      deadline: r.state === 'completed' ? null : classifyDeadline(r.dueAt, now),
    })),
    decisions: decisions.map((r) => ({
      ...publicRecord(r),
      superseded: superseded.has(r._id.toHexString()),
    })),
  };
}

export async function reminders(userId) {
  const { rows } = await sql.query(
    'SELECT conversation_id FROM memberships WHERE user_id=$1',
    [userId],
  );
  const now = new Date();
  const records = await insights
    .find({
      conversationId: { $in: rows.map((r) => r.conversation_id) },
      kind: 'task',
      status: 'confirmed',
      ownerId: userId,
      state: { $in: unfinished },
      dueAt: { $type: 'date', $lte: new Date(+now + 86400000) },
    })
    .sort({ dueAt: 1 })
    .limit(100)
    .toArray();
  return records.map((r) => ({
    ...publicRecord(r),
    deadline: classifyDeadline(r.dueAt, now),
  }));
}

export async function memory(id, userId, question) {
  await membership(id, userId);
  const date = queryDateRange(question);
  const filter = { conversationId: id, ...(date && { createdAt: date }) };
  const rows = await messages
    .find(filter, { projection })
    .sort({ _id: -1 })
    .limit(600)
    .toArray();
  const records = await insights
    .find(
      {
        conversationId: id,
        sourceMessageId: { $in: rows.map((m) => m._id.toHexString()) },
        status: { $in: ['suggested', 'confirmed'] },
      },
      {
        projection: {
          sourceMessageId: 1,
          kind: 1,
          title: 1,
          status: 1,
          state: 1,
          ownerId: 1,
          dueAt: 1,
          supersedesId: 1,
          targetId: 1,
          previousDueAt: 1,
        },
      },
    )
    .toArray();
  const links = await insights
    .find(
      {
        conversationId: id,
        kind: 'decision',
        status: 'confirmed',
        supersedesId: { $type: 'string' },
      },
      { projection: { supersedesId: 1 } },
    )
    .toArray();
  const superseded = new Set(links.map((r) => r.supersedesId));
  const { rows: members } = await sql.query(
    'SELECT u.id,u.name FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.conversation_id=$1',
    [id],
  );
  const bySource = new Map();
  for (const r of records) {
    const list = bySource.get(r.sourceMessageId) || [];
    list.push({
      kind: r.kind,
      title: r.title,
      status: r.status,
      state: r.state,
      owner: members.find((m) => m.id === r.ownerId)?.name || null,
      dueAt: r.dueAt,
      ...(r.kind==='task_change'&&{targetId:r.targetId,previousDueAt:r.previousDueAt}),
      superseded: superseded.has(r._id.toHexString()),
    });
    bySource.set(r.sourceMessageId, list);
  }
  const evidence = rankEvidence(
    question,
    rows.map((r) => ({
      ...source(r),
      records: [
        ...(bySource.get(r._id.toHexString()) || []),
        ...(r.kind === 'action'
          ? [{ kind: 'action', title: r.text, state: r.action?.status }]
          : []),
      ],
    })),
    { dated: !!date },
  );
  const result = await provider.answer(question, evidence);
  // Recheck access after slow inference before returning any text.
  await membership(id, userId);
  return {
    ...result,
    searched: rows.length,
    scope: date
      ? 'Requested UTC date (up to 600 messages)'
      : 'Most recent 600 messages in this conversation',
  };
}
