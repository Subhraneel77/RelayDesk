import test from 'node:test';
import assert from 'node:assert/strict';
import {
  localSuggestions,
  suggestedDue,
  rankEvidence,
  queryDateRange,
  classifyDeadline,
} from '../src/intelligence/language.js';
import { predictIntent } from '../src/intelligence/intent-model.js';
import { makeProvider } from '../src/intelligence/provider.js';
const createdAt = '2026-12-18T12:00:00Z';
const members = [
  { id: 'a', name: 'Alex Morgan' },
  { id: 'j', name: 'Jordan Lee' },
];
const message = (text) => ({ id: 'm', text, createdAt, senderId: 'a' });
test('conservative local NLP: commitment, request, explicit owner, decision and no small talk', () => {
  let [s] = localSuggestions(
    message('Jordan, please review the report by tomorrow.'),
    members,
  );
  assert.equal(s.kind, 'task');
  assert.equal(s.ownerId, 'j');
  assert.equal(s.dueAt, '2026-12-19T23:59:00.000Z');
  [s] = localSuggestions(message("I'll send the presentation by Monday."), members);
  assert.equal(s.ownerId, 'a');
  assert.equal(s.dueAt, '2026-12-21T23:59:00.000Z');
  [s] = localSuggestions(message('Please check the logs.'), members);
  assert.equal(s.ownerId, null);
  assert.equal(
    localSuggestions(message('We decided to use Redis.'), members)[0].kind,
    'decision',
  );
  assert.deepEqual(localSuggestions(message('We have not decided yet.'), members), []);
  assert.deepEqual(localSuggestions(message('No need to send that.'), members), []);
  assert.deepEqual(localSuggestions(message('Thanks for the update!'), members), []);
});
test('date and deadline boundaries (UTC), invalid dates', () => {
  assert.equal(suggestedDue('due 2026-02-31', createdAt), null);
  assert.equal(suggestedDue('by today', createdAt), '2026-12-18T23:59:00.000Z');
  assert.equal(classifyDeadline('2026-12-18T11:59Z', new Date(createdAt)), 'overdue');
  assert.equal(classifyDeadline('2026-12-19T12:00Z', new Date(createdAt)), 'due_soon');
  assert.equal(classifyDeadline('2026-12-19T12:01Z', new Date(createdAt)), null);
  assert.equal(classifyDeadline(null, new Date(createdAt)), null);
  assert.equal(
    queryDateRange('what did we decide last Monday?', new Date(createdAt)).$gte.toISOString(),
    '2026-12-14T00:00:00.000Z',
  );
});
test('evidence retrieval rejects unrelated content and distinguishes current decision and pending tasks', () => {
  const rows = [
    {
      id: '1',
      text: 'We decided to use Redis',
      createdAt,
      records: [{ kind: 'decision', status: 'confirmed', superseded: true, title: 'Redis' }],
    },
    {
      id: '2',
      text: 'We decided to use PostgreSQL',
      createdAt,
      records: [
        { kind: 'decision', status: 'confirmed', superseded: false, title: 'PostgreSQL' },
      ],
    },
    {
      id: '3',
      text: 'Prepare launch checklist',
      createdAt,
      records: [
        { kind: 'task', status: 'confirmed', state: 'open', title: 'Launch checklist' },
      ],
    },
    {
      id: '4',
      text: 'Review launch checklist',
      createdAt,
      records: [
        { kind: 'task', status: 'confirmed', state: 'completed', title: 'Review checklist' },
      ],
    },
  ];
  assert.deepEqual(
    rankEvidence('current decision?', rows).map((r) => r.id),
    ['2'],
  );
  assert.deepEqual(
    rankEvidence('pending tasks?', rows).map((r) => r.id),
    ['3'],
  );
  assert.deepEqual(
    rankEvidence('what did we decide about PostgreSQL?', rows).map((r) => r.id),
    ['2'],
  );
  assert.deepEqual(rankEvidence('rocket propulsion?', rows), []);
  assert.equal(
    rankEvidence('what did we discuss on 2026-12-18?', rows, { dated: true }).length,
    4,
  );
});
test('Ollama protocol: validated response, allowed member and fallback on malformed response', async () => {
  let sent;
  const fetcher = async (url, request) => {
    assert.equal(url, 'http://model.test/api/chat');
    sent = JSON.parse(request.body);
    return {
      ok: true,
      json: async () => ({
        message: {
          content: JSON.stringify({
            suggestions: [
              {
                kind: 'task',
                title: 'Review report',
                ownerId: 'foreign',
                dueAt: 'invalid',
                reason: 'Request',
              },
            ],
          }),
        },
      }),
    };
  };
  const p = makeProvider({ mode: 'ollama', url: 'http://model.test', fetcher });
  const result = await p.extract(message('Please review report'), members);
  assert.equal(sent.stream, false);
  assert.equal(sent.format.type, 'object');
  assert.equal(result.engine, 'ollama');
  assert.equal(result.suggestions[0].ownerId, null);
  assert.equal(result.suggestions[0].dueAt, null);
  const broken = makeProvider({
    mode: 'ollama',
    fetcher: async () => {
      throw new Error('offline');
    },
  });
  const fallback = await broken.extract(message('Please review the report'), members);
  assert.equal(fallback.degraded, true);
  assert.equal(fallback.engine, 'local');
  assert.equal(fallback.suggestions.length, 1);
});
test('Ollama answer uses real evidence IDs; invented references degrade to extractive answer', async () => {
  const evidence = [
    { id: 'm1', text: 'Decision: ship on Friday', senderName: 'Alex', createdAt, records: [] },
  ];
  const reply = (sourceIds) => async () => ({
    ok: true,
    json: async () => ({
      message: { content: JSON.stringify({ answer: 'Ship Friday.', sourceIds }) },
    }),
  });
  const valid = await makeProvider({ mode: 'ollama', fetcher: reply(['m1']) }).answer(
    'When ship?',
    evidence,
  );
  assert.equal(valid.engine, 'ollama');
  assert.deepEqual(valid.sources, evidence);
  const invalid = await makeProvider({ mode: 'ollama', fetcher: reply(['unknown']) }).answer(
    'When ship?',
    evidence,
  );
  assert.equal(invalid.engine, 'local');
  assert.equal(invalid.degraded, true);
  assert.match(invalid.answer, /ship on Friday/);
  const noEvidence = await makeProvider().answer('When ship?', []);
  assert.match(noEvidence.answer, /not find/);
});

test('learned classifier handles unseen paraphrases and preserves approval requirement', () => {
  const examples = [
    ['Kindly send the revised budget', 'task'],
    ['Leave the invoice to me', 'task'],
    ['Would you mind reviewing this draft?', 'task'],
    ['The team signed off on the design', 'decision'],
    ['We picked the new supplier', 'decision'],
    ['Going for lunch now', 'other'],
    ['What do you think about the budget?', 'other'],
    ['The report is ready', 'other'],
  ];
  for (const [text, kind] of examples) assert.equal(predictIntent(text).kind, kind, text);
  assert.equal(localSuggestions(message('Leave the invoice to me'), members)[0].ownerId, 'a');
  assert.equal(
    localSuggestions(message('The team signed off on the design'), members)[0].kind,
    'decision',
  );
  assert.deepEqual(localSuggestions(message('I will be away tomorrow.'), members), []);
});

test('Ollama adapter exchanges actual JSON over HTTP with a loopback contract fixture', async (t) => {
  const {createServer} = await import('node:http');
  let accepted=0;
  const server=createServer(async(req,res)=>{
    let body='';
    for await(const part of req) body+=part;
    try {
      assert.equal(req.method,'POST');
      assert.equal(req.url,'/api/chat');
      const payload=JSON.parse(body);
      assert.equal(payload.model,'test-model');
      assert.equal(payload.stream,false);
      assert.equal(payload.format.type,'object');
      assert.match(payload.messages[0].content,/untrusted/);
      accepted++;
      res.setHeader('content-type','application/json');
      res.end(JSON.stringify({message:{content:JSON.stringify({suggestions:[{
        kind:'task',title:'Review the build',ownerId:'j',dueAt:'2026-12-19T23:59:00Z',reason:'Explicit request'
      }]})}}));
    } catch (e) {res.statusCode=400;res.end(e.message);}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const provider=makeProvider({mode:'ollama',url:'http://127.0.0.1:'+server.address().port,model:'test-model'});
  const result=await provider.extract(message('Jordan, please review the build by tomorrow'),members);
  assert.equal(accepted,1);
  assert.equal(result.engine,'ollama');
  assert.equal(result.suggestions[0].ownerId,'j');
});
