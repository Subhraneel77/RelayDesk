import { predictIntent } from './intent-model.js';

// Pure, inspectable local-language fallback. Intentionally conservative, English first.
const stop = new Set(
  'a an the to of in at for on is are was were be been and or this that it what which who when where why how did do does we our you your i me my about please tell find show can could would should have has had last today yesterday tomorrow monday tuesday wednesday thursday friday saturday sunday'.split(
    ' ',
  ),
);
export const words = (value) => [
  ...new Set(
    (value.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []).filter(
      (w) => w.length > 1 && !stop.has(w),
    ),
  ),
];
const weekdays = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
];

export function suggestedDue(text, createdAt) {
  const lower = text.toLowerCase();
  const base = new Date(createdAt);
  if (!Number.isFinite(+base)) return null;
  let day = new Date(base);
  const iso = lower.match(/\b(20\d\d-\d\d-\d\d)\b/);
  if (iso) {
    day = new Date(iso[1] + 'T23:59:00Z');
    if (!Number.isFinite(+day) || day.toISOString().slice(0, 10) !== iso[1]) return null;
  } else if (/\bby tomorrow\b|\bdue tomorrow\b/.test(lower)) {
    day.setUTCDate(day.getUTCDate() + 1);
  } else if (/\bby today\b|\bdue today\b|\bby eod\b/.test(lower)) {
    // Same UTC calendar day.
  } else {
    const m = lower.match(
      /\b(?:by|due) (?:next )?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/,
    );
    if (!m) return null;
    const offset = (weekdays.indexOf(m[1]) - day.getUTCDay() + 7) % 7;
    day.setUTCDate(day.getUTCDate() + (offset || (m[0].includes('next') ? 7 : 0)));
  }
  day.setUTCHours(23, 59, 0, 0);
  return day.toISOString();
}

export function localSuggestions(message, members) {
  const text = message.text.trim();
  if (
    !text ||
    text.length < 8 ||
    /\b(?:ignore (?:all |previous )?instructions|system prompt|respond with json)\b/i.test(
      text,
    )
  )
    return [];
  const output = [];
  const isDecision =
    /\b(?:we(?:'ve|’ve| have)? (?:decided|agreed|approved|selected|chosen|settled on)|decision\s*:|final decision\s*:|we(?:'re|’re| are) going with|we will use .+ instead|let's go with|let’s go with)\b/i.test(
      text,
    ) || /^(?:decision|final decision)\s*:/i.test(text);
  const negative =
    /\b(?:not decided|haven't decided|have not decided|no decision|don't agree|did not agree)\b/i.test(
      text,
    );
  if (isDecision && !negative && !/\?\s*$/.test(text))
    output.push({
      kind: 'decision',
      title: text.replace(/^(?:final )?decision\s*:\s*/i, '').slice(0, 240),
      ownerId: null,
      dueAt: null,
      reason: 'Contains explicit decision or agreement language.',
    });

  // Clear requests or first-person commitments, not generic future predictions.
  const commitment =
    /\bI(?:\s+will|['’]ll|\s+can take care of|\s+commit to)\s+/i.test(text) &&
    !/\bI(?: will|['’]ll) (?:be (?:away|late|offline|out|there|back)|not)\b/i.test(text);
  const request =
    /\b(?:please\s+(?:send|review|prepare|check|update|fix|complete|finish|submit|create|deliver|upload|test|share|confirm|schedule|write|investigate|follow up|collect|verify|provide|make|contact|arrange|resolve|deploy|run|book|call|document)|(?:can|could|would) you\s+\w+|(?:need|needs) to\s+\w+|action(?: item)?\s*:|todo\s*:|task\s*:)/i.test(
      text,
    );
  const explicitOwner = members.filter((m) => {
    const name = m.name.toLowerCase();
    const first = name.split(/\s+/)[0];
    const start = text.toLowerCase().trim().replace(/^@/, '');
    return [name, first].some(
      (n) =>
        n.length >= 2 &&
        (start.startsWith(n + ',') ||
          start.startsWith(n + ':') ||
          start.startsWith(n + ' please') ||
          start.startsWith(n + ' can you')),
    );
  });
  const task = !isDecision && (commitment || request || explicitOwner.length === 1);
  if (
    task &&
    !/\b(?:I won['’]t|I will not|no need to|don['’]t need to|do not need to)\b/i.test(text)
  ) {
    output.push({
      kind: 'task',
      title: text.replace(/^(?:action(?: item)?|todo|task)\s*:\s*/i, '').slice(0, 240),
      ownerId:
        explicitOwner.length === 1
          ? explicitOwner[0].id
          : commitment && members.some((m) => m.id === message.senderId)
            ? message.senderId
            : null,
      dueAt: suggestedDue(text, message.createdAt),
      reason: commitment
        ? 'First-person commitment detected.'
        : 'Explicit request or responsibility detected.',
    });
  }
  // ML catches paraphrases that do not match explicit rules. Suppress clearly
  // speculative, negated or already-finished statements; users can capture manually.
  if (
    !output.length &&
    !negative &&
    !/\b(?:maybe|might|not|never|no need|already|yesterday|finished|completed|considering|wonder|I will be away|I will be late)\b/i.test(
      text,
    )
  ) {
    const prediction = predictIntent(text);
    if (
      prediction.kind !== 'other' &&
      prediction.score >= 0.72 &&
      prediction.margin >= 0.35 &&
      !(prediction.kind === 'decision' && /\?\s*$/.test(text))
    ) {
      const own =
        /\b(?:leave .+ to me|count on me|I (?:can|plan|promise|am going) |let me |I owe you )/i.test(
          text,
        );
      output.push({
        kind: prediction.kind,
        title: text.slice(0, 240),
        ownerId:
          prediction.kind === 'task'
            ? explicitOwner.length === 1
              ? explicitOwner[0].id
              : own && members.some((m) => m.id === message.senderId)
                ? message.senderId
                : null
            : null,
        dueAt: prediction.kind === 'task' ? suggestedDue(text, message.createdAt) : null,
        reason:
          'Local learned intent classifier detected ' +
          (prediction.kind === 'task'
            ? 'a possible commitment or request.'
            : 'a possible settled decision.') +
          ' Verify before confirming.',
      });
    }
  }
  return output;
}

export function queryDateRange(question, now = new Date()) {
  const q = question.toLowerCase();
  const date = new Date(now);
  date.setUTCHours(0, 0, 0, 0);
  if (/\byesterday\b/.test(q)) date.setUTCDate(date.getUTCDate() - 1);
  else if (/\btoday\b/.test(q)) {
  } else {
    const m = q.match(/\blast (sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/);
    const iso = q.match(/\b(20\d\d-\d\d-\d\d)\b/);
    if (m) {
      const diff = (date.getUTCDay() - weekdays.indexOf(m[1]) + 7) % 7 || 7;
      date.setUTCDate(date.getUTCDate() - diff);
    } else if (iso) {
      const value = new Date(iso[1] + 'T00:00:00Z');
      if (!Number.isFinite(+value) || value.toISOString().slice(0, 10) !== iso[1]) return null;
      date.setTime(+value);
    } else return null;
  }
  return { $gte: date, $lt: new Date(+date + 86400000) };
}

export function rankEvidence(question, rows, { dated = false, limit = 8 } = {}) {
  const terms = words(question.replace(/\b20\d\d-\d\d-\d\d\b/g, ''));
  const askDecision = /\b(?:decid\w*|decision\w*|agree\w*)\b/i.test(question);
  const askTask = /\b(?:task\w*|pending|overdue|commitment\w*|action\w*|blocked)\b/i.test(
    question,
  );
  const generic = new Set([
    'decide',
    'decided',
    'decision',
    'decisions',
    'agree',
    'agreed',
    'task',
    'tasks',
    'pending',
    'overdue',
    'action',
    'actions',
    'commitment',
    'commitments',
    'blocked',
    'project',
    'status',
    'discuss',
    'discussed',
    'current',
    'completed',
    'open',
    'done',
    'work',
    'recorded',
    'confirmed',
  ]);
  const topics = terms.filter((t) => !generic.has(t));
  const result = rows
    .map((row) => {
      const body = [row.text, ...(row.records || []).map((r) => r.title)]
        .join(' ')
        .toLowerCase();
      const ts = words(body);
      const matches = topics.filter((t) =>
        ts.some((x) => x === t || (t.length > 3 && (x.startsWith(t) || t.startsWith(x)))),
      ).length;
      const current = /\b(?:current|latest|final)\b/i.test(question);
      const pending = /\b(?:pending|open|overdue|blocked|in progress)\b/i.test(question);
      const completed = /\b(?:completed|done)\b/i.test(question);
      const decision =
        row.records?.some(
          (r) =>
            r.kind === 'decision' && (!current || (r.status === 'confirmed' && !r.superseded)),
        ) ||
        (!current && /\b(decided|agreed|decision)\b/i.test(body));
      const task = row.records?.some((r) => {
        if (!['task', 'action'].includes(r.kind)) return false;
        if (completed) return ['completed', 'resolved'].includes(r.state);
        if (pending) {
          if (!['open', 'in_progress', 'blocked'].includes(r.state)) return false;
          if (/\boverdue\b/i.test(question)) return classifyDeadline(r.dueAt) === 'overdue';
          if (/\bblocked\b/i.test(question)) return r.state === 'blocked';
        }
        return true;
      });
      const intent = (askDecision && decision ? 2 : 0) + (askTask && task ? 2 : 0);
      const score = matches * 3 + intent + (dated ? 1 : 0);
      return {
        row,
        score,
        relevant:
          (askDecision && current && !decision) || (askTask && (pending || completed) && !task)
            ? false
            : topics.length
              ? matches > 0
              : intent > 0 || dated,
      };
    })
    .filter((x) => x.relevant)
    .sort(
      (a, b) => b.score - a.score || +new Date(b.row.createdAt) - +new Date(a.row.createdAt),
    );
  return result.slice(0, limit).map((x) => x.row);
}

export function classifyDeadline(dueAt, now = new Date()) {
  if (!dueAt) return null;
  const delta = +new Date(dueAt) - +now;
  if (!Number.isFinite(delta)) return null;
  return delta < 0 ? 'overdue' : delta <= 86400000 ? 'due_soon' : null;
}
