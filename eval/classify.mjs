// Run the same production provider used by the API, without databases or HTTP.
// All fixtures are isolated single messages; contextual linking is tested separately.
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { cpus } from 'node:os';
import { makeProvider } from '../api/src/intelligence/provider.js';
import { predictIntent } from '../api/src/intelligence/intent-model.js';

const { rows, benchmarkRuns = 10 } = JSON.parse(readFileSync(0, 'utf8'));
const provider = makeProvider({ mode: 'local' });
const members = [
  { id: 'a', name: 'Alex Morgan' },
  { id: 'j', name: 'Jordan Lee' },
  { id: 's', name: 'Sam Rivera' },
];
const timestamp = '2026-12-18T12:00:00.000Z';
const infer = async (row) => {
  const result = await provider.extract({
    id: row.id, text: row.text, senderId: 'a', createdAt: timestamp,
  }, members, {});
  if (result.engine !== 'local' || result.degraded) {
    throw new Error('Expected deterministic local provider');
  }
  // The actual store has no independent reminder intent. Dated tasks become
  // reminder-eligible after confirmation. Multiple simultaneous intents are
  // outside this single-label dataset; report them as an explicit error.
  const labels = result.suggestions.map((s) => {
    if (s.kind === 'task') return s.dueAt ? 'reminder' : 'task';
    return s.kind;
  });
  const distinct = [...new Set(labels)];
  return distinct.length === 0 ? 'noise'
    : distinct.length === 1 ? distinct[0] : 'multiple';
};
const predictions = [];
for (const row of rows) {
  const raw = predictIntent(row.text);
  predictions.push({
    id: row.id,
    predicted: await infer(row),
    raw: raw.kind === 'other' ? 'noise' : raw.kind,
  });
}
// First pass above warms JS and excludes model initialization. This measures
// in-process provider latency, not end-to-end messaging/network latency.
const timings = [];
for (let run = 0; run < benchmarkRuns; run++) {
  for (const row of rows) {
    const start = performance.now();
    await infer(row);
    timings.push(performance.now() - start);
  }
}
timings.sort((a, b) => a - b);
const quantile = (q) => timings.length ? timings[Math.ceil(timings.length * q) - 1] : null;
process.stdout.write(JSON.stringify({
  predictions,
  benchmark: {
    scope: 'Warmed in-process local provider, sequential requests; excludes model initialization, DB, networking and UI',
    samples: timings.length,
    p50_ms: quantile(0.5),
    p95_ms: quantile(0.95),
    node: process.version,
    cpu: cpus()[0]?.model ?? 'unknown',
    architecture: process.arch,
  },
}));
