import test from 'node:test';
import assert from 'node:assert/strict';
import { contextualSuggestion, detectScheduleChange, rankTaskCandidates } from '../src/intelligence/context.js';
import { makeProvider } from '../src/intelligence/provider.js';
import { localSuggestions } from '../src/intelligence/language.js';
const now = '2026-12-18T12:00:00.000Z'; // Friday
const monday = '2026-12-21T23:59:00.000Z';
const tomorrow = '2026-12-19T23:59:00.000Z';
const msg = (text, id = '999', createdAt = now) => ({
  id,
  text,
  createdAt,
  senderId: 'j',
  senderName: 'Jordan Lee'
});
const source = (text, id, h) => msg(text, id, '2026-12-18T' + h + ':00:00.000Z');
const task = (id, title, s, extra = {}) => ({
  id,
  title,
  source: s,
  revision: 0,
  status: 'confirmed',
  state: 'open',
  ownerId: 'j',
  dueAt: '2026-12-18T23:59:00.000Z',
  ...extra
});
const demo = task('demo', 'Prepare product launch demo', source('Jordan, please prepare the product launch demo by Friday', '100', '09'));
const deck = task('deck', 'Create investor presentation', source('Prepare the investor presentation by Friday', '110', '09'));
const invoice = task('invoice', 'Review vendor invoice', source('Review the vendor invoice by Friday', '120', '08'));
const filler = ['Good morning', 'The build is running', 'Thanks!', 'I am online', 'Okay', 'Great'].map((text, i) => msg(text, '2' + i, '2026-12-18T10:0' + i + ':00.000Z'));
const context = (tasks, recentMessages) => ({
  tasks,
  recentMessages,
  memberNames: ['Jordan Lee', 'Alex Morgan']
});
const single = context([demo], [demo.source, ...filler]);
const multiple = context([demo, invoice], [invoice.source, demo.source, ...filler]);
const providers = () => makeProvider();
test('six intervening messages: link to existing task instead of creating a new one', async () => {
  const text = 'Let’s push that to Monday';
  const original = localSuggestions(msg(text), []);
  assert.ok(!original.some(s => s.kind === 'task_change'));
  const r = await providers().extract(msg(text), [{
    id: 'j',
    name: 'Jordan Lee'
  }], single);
  assert.equal(r.suggestions.length, 1);
  const [change] = r.suggestions;
  assert.equal(change.kind, 'task_change');
  assert.equal(change.recommendedTargetId, 'demo');
  assert.equal(change.dueAt, monday);
  assert.equal(change.candidates[0].source.id, demo.source.id);
  assert.equal(change.candidates[0].dueAt, demo.dueAt);
  assert.match(change.candidates[0].reasons.join(' '), /7 message/);
});
test('context challenge set: paraphrases, typos, scope, ambiguity, and negative controls', () => {
  const explicitContext = context([deck, invoice, demo], [deck.source, invoice.source, demo.source, ...filler]);
  const cases = [['Let’s push that to Monday', single, 'demo', monday], ['could we move it to mon?', single, 'demo', monday], ['pls shift that to nxt mon', single, 'demo', monday], ['bump it to tmrw pls', single, 'demo', tomorrow], ['actually, mon instead', single, 'demo', monday], ['sorry, tomorrow instead', single, 'demo', tomorrow], ['push it back to next week', single, 'demo', null], ['Let’s push that to Monday or Tuesday', single, 'demo', null], ['move it from Friday to Monday', single, 'demo', monday], ['push it to Monday instead of Friday', single, 'demo', monday], ['move it to Monday instead of Friday at 4pm', single, 'demo', monday], ['shift it to Mon at 10:30', single, 'demo', '2026-12-21T10:30:00.000Z'], ['push it to Monday morning', single, 'demo', null], ['move it to day after tomorrow', single, 'demo', '2026-12-20T23:59:00.000Z'], ['can we bump the slidedeck to nxt mon?', explicitContext, 'deck', monday], ['push the invocie to Mon', explicitContext, 'invoice', monday], ['shift the investor slides to Monday instead of Friday', explicitContext, 'deck', monday], ['let’s push that to Monday', multiple, null, monday], ['new deadline: 2026-02-31', single, 'demo', null], ['updated deadline: 2026-12-25', single, 'demo', '2026-12-25T23:59:00.000Z'], ['make that Monday', single, 'demo', monday], ['could you make it Mon please?', single, 'demo', monday], ['That one can wait till Mon', single, 'demo', monday], ['We need until Mon for the investor slides', explicitContext, 'deck', monday], ['Mon works better for the vendor invoice', explicitContext, 'invoice', monday], ["won't make Friday, can we do Monday?", single, 'demo', monday], ['move the demo to maybe Monday', single, 'demo', null], ['let’s move that meeting to Monday', single, null, monday], ['push that to Monday', context([demo], [demo.source, ...filler, msg('Our lunch is on Friday', '400', '2026-12-18T11:00:00Z')]), null, monday], ['do not push that to Monday', single, 'none', null], ["don't move it to Monday", single, 'none', null], ['is it due Monday?', single, 'none', null], ['when is the deadline?', single, 'none', null], ['push it to production', single, 'none', null], ['let’s move lunch to Monday', single, 'none', null], ['thanks for the update', single, 'none', null], ['I will send the demo by Monday', single, 'none', null],
  // ordinary commitment, not revision
  ['push that to Monday', context([], filler), 'none', null], ['deadline changed to Monday', context([], filler), null, monday]];
  for (const [text, ctx, target, dueAt] of cases) {
    const proposal = contextualSuggestion(msg(text), ctx);
    if (target === 'none') assert.equal(proposal, null, text);else {
      assert.equal(proposal?.kind, 'task_change', text);
      assert.equal(proposal.recommendedTargetId, target, text);
      assert.equal(proposal.dueAt, dueAt, text);
    }
  }
  console.log('Context scenario checks:', cases.length, '/', cases.length);
});
test('intervening topic references help find an older task, but unrelated and future tasks do not', () => {
  const old = task('old', 'Prepare accessibility report', source('Prepare accessibility report', '009', '01'));
  const unrelated = task('unrelated', 'Configure database migration', source('Configure database migration', '010', '01'));
  const future = task('future', 'Prepare launch demo', msg('Prepare launch demo', '9999', '2026-12-19T11:00:00.000Z'));
  const completion = task('completed', 'Prepare launch demo', demo.source, {
    state: 'completed'
  });
  const recentMention = msg('The accessibility report has a few missing figures', '600', '2026-12-18T11:30:00.000Z');
  const r = rankTaskCandidates(msg('push that to Monday'), context([old, unrelated, future, completion], [...filler, recentMention]));
  assert.equal(r.recommendedTargetId, 'old');
  assert.ok(r.candidates[0].evidence.some(e => e.id === recentMention.id));
  assert.ok(!r.candidates.some(c => ['future', 'completed'].includes(c.id)));
});
test('unconfirmed original task remains an eligible candidate', () => {
  const draft = {
    ...demo,
    status: 'suggested',
    state: null
  };
  const r = contextualSuggestion(msg('let’s move that to Monday'), context([draft], [draft.source, ...filler]));
  assert.equal(r?.recommendedTargetId, draft.id);
  assert.equal(r.candidates[0].status, 'suggested');
});
test('Ollama receives preceding context, validates links, preserves ambiguity and cannot invent candidates', async () => {
  let request;
  const reply = (targetId, evidenceIds, dueAt = monday) => async (url, r) => {
    request = JSON.parse(r.body);
    return {
      ok: true,
      json: async () => ({
        message: {
          content: JSON.stringify({
            suggestions: [{
              kind: 'task_change',
              title: 'Deadline update',
              ownerId: null,
              dueAt,
              reason: 'Contextual change',
              targetId,
              evidenceIds
            }]
          })
        }
      })
    };
  };
  const make = fetcher => makeProvider({
    mode: 'ollama',
    fetcher
  });
  const r = await make(reply('demo', [demo.source.id])).extract(msg('Let’s push that to Monday'), [], multiple);
  assert.ok(request.messages[1].content.includes(demo.source.text));
  assert.equal(r.engine, 'ollama');
  assert.equal(r.suggestions[0].modelTargetId, 'demo');
  assert.equal(r.suggestions[0].recommendedTargetId, null);
  const forged = await make(reply('fake', ['invented'])).extract(msg('Let’s push that to Monday'), [], single);
  assert.equal(forged.engine, 'local');
  assert.equal(forged.suggestions[0].recommendedTargetId, 'demo');
  assert.equal(forged.suggestions[0].modelTargetId, undefined);
  const nuanced = await make(reply('demo', [demo.source.id])).extract(msg('Give that another weekend'), [], single);
  assert.equal(nuanced.engine, 'ollama');
  assert.equal(nuanced.suggestions[0].kind, 'task_change');
  assert.equal(nuanced.suggestions[0].dueAt, null, 'model must not invent a precise date');
  const uncertain = await make(reply('demo', [demo.source.id])).extract(msg('push it to Monday or Tuesday'), [], single);
  assert.equal(uncertain.suggestions[0].dueAt, null);
  const broken = await make(async () => {
    throw Error('offline');
  }).extract(msg('push it to Monday'), [], single);
  assert.equal(broken.degraded, true);
  assert.equal(broken.suggestions[0].recommendedTargetId, 'demo');
});
