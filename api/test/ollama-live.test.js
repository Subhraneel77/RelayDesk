// Explicit opt-in: a REAL running Ollama model is required. Not a fixture test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeProvider } from '../src/intelligence/provider.js';
const provider = makeProvider({
  mode: 'ollama',
  url: process.env.OLLAMA_URL,
  model: process.env.OLLAMA_MODEL,
  timeoutMs: 120000,
});
test('real local Ollama extraction and evidence citation', { timeout: 400000 }, async () => {
  const members = [
    { id: 'alex', name: 'Alex Morgan' },
    { id: 'jordan', name: 'Jordan Lee' },
  ];
  const msg = {
    id: 'a',
    senderId: 'alex',
    text: 'Kindly review the prototype, Jordan, by tomorrow.',
    createdAt: '2026-12-18T10:00:00Z',
  };
  const draft = await provider.extract(msg, members);
  assert.equal(
    draft.engine,
    'ollama',
    'Model not reachable or returned invalid JSON; check model installation and logs',
  );
  assert.ok(
    draft.suggestions.some((s) => s.kind === 'task'),
    'The real model missed an explicit request',
  );
  const decision = await provider.extract(
    { ...msg, text: 'We approved a staged release to the engineering team.' },
    members,
  );
  assert.equal(decision.engine, 'ollama');
  assert.ok(decision.suggestions.some((s) => s.kind === 'decision'));
  const r = await provider.answer('Which team gets the pilot?', [
    {
      id: 'msg-1',
      senderName: 'Alex',
      text: 'We approved a staged release to the engineering team.',
      createdAt: msg.createdAt,
      records: [
        { kind: 'decision', status: 'confirmed', title: 'Pilot for engineering team' },
      ],
    },
  ]);
  assert.equal(
    r.engine,
    'ollama',
    'A genuine model response with a valid evidence ID is required',
  );
  assert.ok(r.sources.some((s) => s.id === 'msg-1'));
  assert.match(r.answer, /engineering/i);
  console.log('Verified actual model:', provider.model);
});
