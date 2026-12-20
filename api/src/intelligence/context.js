// Context-aware, dependency-free task rescheduling. Scores rank evidence; they
// are NOT calibrated probabilities. Never mutate a task from model output.
import { words } from './language.js';
const weekdays = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const substitutions = [[/\b(?:tmrw|tmr|tomoz|tommorow|tomoro)\b/g, 'tomorrow'], [/\b(?:nxt)\b/g, 'next'], [/\b(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)\b/g, m => ({
  mon: 'monday',
  tue: 'tuesday',
  tues: 'tuesday',
  wed: 'wednesday',
  thu: 'thursday',
  thur: 'thursday',
  thurs: 'thursday',
  fri: 'friday',
  sat: 'saturday',
  sun: 'sunday'
})[m]], [/\b(?:resched|reshedule|resheduled)\b/g, 'reschedule'], [/\b(?:pls|plz)\b/g, 'please']];
export function normalizeChat(value) {
  let text = String(value || '').normalize('NFKC').toLowerCase().replace(/[‘’]/g, "'").replace(/[—–]/g, ' ').replace(/\s+/g, ' ').trim();
  for (const [re, replacement] of substitutions) text = text.replace(re, replacement);
  return text;
}
const datePattern = 'day after tomorrow|tomorrow|today|eod|end of (?:the )?day|(?:next |this )?(?:' + weekdays.join('|') + ')|20\\d{2}-\\d{2}-\\d{2}|next week|later this week';
const dateRE = new RegExp('\\b(?:' + datePattern + ')\\b', 'gi');
const changeVerb = /\b(?:push(?:ing|ed)?(?:\s+(?:it|that|this))?(?:\s+back)?|move[ds]?|moving|shift(?:ed|ing)?|reschedul\w*|postpon\w*|delay\w*|bump\w*|bring (?:it |that |this )?forward|extend\w*|slip(?:ped|ping)?|defer\w*|roll (?:it |that |this )?over)\b/i;
const explicitDeadline = /\b(?:deadline|due date|due|eta|delivery date)\b/i;
const changeCue = /\b(?:instead|rather than|not .* anymore|now|new deadline|updated deadline|change[ds]?)\b/i;
const reference = /\b(?:it|that|this|the above|same task|that one|this one|the task|the deadline)\b/i;
function dateValue(phrase, timeText, createdAt) {
  const d = new Date(createdAt);
  if (!Number.isFinite(+d)) return null;
  d.setUTCHours(0, 0, 0, 0);
  if (/^20\d{2}-\d{2}-\d{2}$/.test(phrase)) {
    const exact = new Date(phrase + 'T00:00:00Z');
    if (!Number.isFinite(+exact) || exact.toISOString().slice(0, 10) !== phrase) return null;
    d.setTime(+exact);
  } else if (phrase === 'day after tomorrow') d.setUTCDate(d.getUTCDate() + 2);else if (phrase === 'tomorrow') d.setUTCDate(d.getUTCDate() + 1);else if (['today', 'eod', 'end of day', 'end of the day'].includes(phrase)) {} else {
    const day = weekdays.indexOf(phrase.replace(/^(next|this) /, ''));
    if (day < 0) return null; // "next week" is deliberately not a calendar date.
    let offset = (day - d.getUTCDay() + 7) % 7;
    // Plain weekday = nearest occurrence including today. "next Monday" =
    // strictly upcoming occurrence, not a particular regional week convention.
    if (!offset && phrase.startsWith('next ')) offset = 7;
    d.setUTCDate(d.getUTCDate() + offset);
  }
  let hour = 23,
    minute = 59;
  if (/\b(?:morning|afternoon|evening|night)\b/.test(timeText)) return null;
  if (/\b(?:at )?noon\b/.test(timeText)) {
    hour = 12;
    minute = 0;
  }
  const time = timeText.match(/\b(?:at|by)\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/i);
  if (time) {
    hour = Number(time[1]);
    minute = Number(time[2] || 0);
    if (time[3]) {
      if (hour < 1 || hour > 12) return null;
      hour = hour % 12 + (time[3] === 'pm' ? 12 : 0);
    } else if (!time[2]) return null; // "at 5" is ambiguous.
    if (hour > 23 || minute > 59) return null;
  }
  d.setUTCHours(hour, minute, 0, 0);
  return d.toISOString();
}

// Keep date extraction independent of the intent classifier. The LLM can
// recognize paraphrases, but a precise deadline is never invented from them.
export function parseScheduleDate(message) {
  const text = normalizeChat(message.text);
  const dates = [...text.matchAll(dateRE)];
  // "from Friday to Monday" and "Monday instead of Friday" specify a unique
  // destination. Multiple alternatives are intentionally left unresolved.
  let picked = null;
  if (dates.length === 1 && !/\b(?:maybe|perhaps|possibly)\b/.test(text)) picked = dates[0];else if (dates.length > 1 && !/\b(?:or|either|maybe|perhaps)\b/.test(text)) {
    const destination = dates.filter(m => /\b(?:to|until|till|for|by)\s*$/.test(text.slice(0, m.index)));
    const instead = dates.filter(m => /^\s+(?:instead(?: of)?|rather than|not)\b/.test(text.slice(m.index + m[0].length)));
    const correction = dates.filter(m => /\b(?:actually|make it|make that|let's do|can we do|how about|what about)\s*[,.:]?\s*$/.test(text.slice(0, m.index)));
    if (instead.length === 1) picked = instead[0];else if (destination.length === 1) picked = destination[0];else if (correction.length === 1) picked = correction[0];
  }
  const following = picked ? text.slice(picked.index + picked[0].length) : '';
  // Time attached to the old date is not the time of the new date.
  const timeTail = following.split(/\b(?:instead of|rather than|from|not|or)\b/)[0].slice(0, 30);
  const dueAt = picked ? dateValue(picked[0], timeTail, message.createdAt) : null;
  return dueAt;
}
export function detectScheduleChange(message) {
  const text = normalizeChat(message.text);
  if (!text || /\b(?:ignore .*instructions|system prompt|respond with json|pretend to be)\b/.test(text)) return null;
  // Negated actions and hypothetical/date questions are not approved change requests.
  if (/\b(?:don'?t|do not|must not|shouldn'?t|cannot|can'?t|won'?t|will not|never)\s+(?:push|move|shift|reschedul|postpon|delay|bump|extend|defer|change)/.test(text)) return null;
  if (/\b(?:not (?:pushing|moving|changing|delaying|rescheduling)|no change|keep (?:it|that|the deadline) (?:as is|unchanged))\b/.test(text)) return null;
  const dates = [...text.matchAll(dateRE)];
  const verb = changeVerb.test(text);
  const deadline = explicitDeadline.test(text);
  const cue = changeCue.test(text);
  const pronoun = reference.test(text);
  // A schedule question alone ("is it due Monday?") is not a request to change.
  const elliptical = dates.length > 0 && /^(?:actually[, ]+|sorry[, ]+|no[, ]+)?(?:make (?:it|that) |how about |what about )?(?:the )?(?:day after tomorrow|tomorrow|today|(?:next |this )?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)|20\d{2}-\d{2}-\d{2})(?:\s+(?:instead|works (?:better|for me)|is better|then|please))?[.!?]*$/.test(text) && (cue || /^(?:actually|sorry|no[, ]|make|how about|what about)/.test(text));
  const alternativeDate = dates.length > 0 && /\b(?:instead|rather than|works better|is better|make (?:it|that)|(?:can|could) wait (?:until|till)|(?:need|needs) (?:until|till)|give (?:me|us) (?:until|till)|(?:won't|cannot|can't|not going to) make|not going to be ready)\b/.test(text);
  const dateChange = verb && (dates.length || deadline || pronoun) || deadline && cue || pronoun && dates.length && cue || elliptical || alternativeDate || /\b(?:new|revised|updated)\s+(?:deadline|due date)\b/.test(text);
  if (!dateChange) return null;
  if (/\b(?:what (?:is|was)|when (?:is|was)|why (?:did|was)|did (?:you|we)|has (?:it|the))\b/.test(text) && !/^what about/.test(text)) return null;
  // Moving/deploying code to a place ("push it to production") is not rescheduling.
  if (!dates.length && !deadline && !/\b(?:postpon\w*|delay\w*|reschedul\w*|push\s+back|push.*\bback|extend\w*|later|earlier|more time)\b/.test(text)) return null;
  const dueAt = parseScheduleDate(message);
  const reason = dueAt ? 'Proposed deadline change; date interpreted relative to the message timestamp (UTC).' : 'Possible deadline change; exact date or time needs human clarification.';
  return {
    dueAt,
    reason,
    normalized: text
  };
}

// Normalize common chat/project synonyms and remove instruction/date vocabulary.
const generic = new Set('actually sorry okay ok yep yeah hey team guys thanks thank please kindly make move moving moved push pushing pushed back shift shifting shifted change changed updated revised reschedule rescheduled postpone postponed delay delayed bump bumped bring forward extend extended defer deferred roll over deadline deadlines due date eta delivery instead rather next this same one task tasks action item thing stuff work please can could would let lets will need review check prepare send share update fix complete finish submit deliver upload test create confirm schedule write make do done use want new old earlier later more time works working better wait waits ready gonna going actually sorry possible maybe perhaps possibly morning afternoon evening night noon won wont isn isnt instead need needs cannot could give us me please tomorrow today yesterday eod day week month monday tuesday wednesday thursday friday saturday sunday end after before from until till at utc am pm by now'.split(' '));
const synonyms = {
  slides: 'presentation',
  slide: 'presentation',
  deck: 'presentation',
  slidedeck: 'presentation',
  presentation: 'presentation',
  docs: 'documentation',
  doc: 'documentation',
  documentation: 'documentation',
  documentations: 'documentation',
  qa: 'testing',
  tests: 'testing',
  testing: 'testing',
  test: 'testing',
  invoice: 'invoice',
  bill: 'invoice',
  billing: 'invoice',
  prototype: 'prototype',
  poc: 'prototype',
  checklist: 'checklist',
  checklists: 'checklist',
  figures: 'numbers',
  metrics: 'numbers',
  numbers: 'numbers',
  budget: 'budget',
  budgets: 'budget'
};
const taskTokens = value => [...new Set(words(normalizeChat(value)).filter(w => !generic.has(w) && !/^(?:\d+(?:am|pm)?|20\d{2})$/.test(w)).map(w => synonyms[w] || w.replace(/(?:ies)$/, 'y').replace(/(?:s)$/, '')))];
function sameToken(a, b) {
  if (a === b) return true;
  if (Math.min(a.length, b.length) < 6 || Math.abs(a.length - b.length) > 1) return false;
  // Single edit (including adjacent transposition) for ordinary messy chat.
  if (a.length === b.length) {
    const different = [...a].map((c, i) => c !== b[i] ? i : -1).filter(i => i >= 0);
    return different.length === 1 || different.length === 2 && different[1] === different[0] + 1 && a[different[0]] === b[different[1]] && a[different[1]] === b[different[0]];
  }
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  let i = 0;
  while (i < short.length && short[i] === long[i]) i++;
  return short.slice(i) === long.slice(i + 1);
}
function overlap(a, b) {
  return a.filter(x => b.some(y => sameToken(x, y))).length;
}
const idOf = t => String(t.id);
function snapshot(task) {
  return {
    id: idOf(task),
    title: task.title,
    revision: task.revision,
    status: task.status,
    state: task.state || null,
    ownerId: task.ownerId || null,
    dueAt: task.dueAt || null,
    source: {
      ...task.source,
      text: task.source.text.slice(0, 600)
    }
  };
}
const prior = (source, message) => source?.id !== message.id && (+new Date(source?.createdAt) < +new Date(message.createdAt) || +new Date(source?.createdAt) === +new Date(message.createdAt) && String(source.id) < String(message.id));
export function rankTaskCandidates(message, context = {}) {
  const timeline = (context.recentMessages || []).filter(m => prior(m, message)).slice(-40);
  const names = new Set((context.memberNames || []).flatMap(name => taskTokens(name)));
  const tokensFor = text => taskTokens(text).filter(w => !names.has(w));
  const currentTokens = tokensFor(message.text);
  const tasks = (context.tasks || []).filter(t => t.source && prior(t.source, message) && (t.status === 'suggested' || t.status === 'confirmed' && ['open', 'in_progress', 'blocked'].includes(t.state)));
  const knownTokens = tasks.map(task => tokensFor(task.title + ' ' + (task.source?.text || '')));
  const competingCalendarTopic = timeline.slice(-4).some(m => {
    const text = normalizeChat(m.text);
    return /\b(?:lunch|dinner|coffee|breakfast|birthday|holiday|vacation|meeting|appointment|call)\b/.test(text) && [...text.matchAll(dateRE)].length > 0 && !knownTokens.some(tokens => overlap(tokensFor(m.text), tokens) > 0);
  });
  const ranked = tasks.map(task => {
    const tokens = tokensFor(task.title + ' ' + (task.source?.text || ''));
    const direct = overlap(currentTokens, tokens);
    const sourceIndex = timeline.findIndex(m => m.id === task.source.id);
    const sourceDistance = sourceIndex < 0 ? Infinity : timeline.length - sourceIndex;
    const matches = timeline.map((m, i) => {
      if (m.id === task.source.id) return null;
      const n = overlap(tokensFor(m.text), tokens);
      return n > 0 ? {
        source: m,
        n,
        distance: timeline.length - i
      } : null;
    }).filter(Boolean).sort((a, b) => a.distance - b.distance);
    const latest = matches[0];
    // Title reference dominates recency, then a recent task-specific discussion
    // and finally the original task's distance. Ownership is a weak tie-breaker.
    const directScore = direct ? 8 + 4 * direct : 0;
    const mentionScore = latest ? Math.max(1, 7 - latest.distance * .45) + Math.min(3, latest.n) : 0;
    const sourceScore = Number.isFinite(sourceDistance) ? Math.max(0, 6 - sourceDistance * .3) : 0;
    const owner = task.ownerId === message.senderId?.toString() ? 0.5 : 0;
    const evidence = matches.slice(0, 3).map(m => ({
      ...m.source,
      text: m.source.text.slice(0, 600)
    }));
    const reasons = [];
    if (direct) reasons.push('Task-specific words match the change message.');
    if (latest) reasons.push('Task is mentioned in recent discussion.');
    if (Number.isFinite(sourceDistance)) reasons.push('Original task is ' + sourceDistance + ' message(s) back.');
    if (owner) reasons.push('Speaker is the recorded owner.');
    return {
      ...snapshot(task),
      score: Math.round((directScore + mentionScore + sourceScore + owner) * 100) / 100,
      direct,
      sourceDistance,
      mentionDistance: latest?.distance ?? Infinity,
      evidence,
      reasons
    };
  }).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  const top = ranked[0],
    runner = ranked[1];
  let recommendedTargetId = null;
  // A vague reference with two plausible recently discussed tasks is ambiguous
  // even when one happens to be slightly more recent.
  if (top) {
    const directUnique = top.direct > 0 && (!runner || top.direct > runner.direct) && (!runner || top.score - runner.score >= 4);
    const recent = top.mentionDistance <= 14 || top.sourceDistance <= 18;
    const rival = ranked.slice(1).some(r => r.mentionDistance <= 14 || r.sourceDistance <= 18 || r.direct > 0);
    if (directUnique || recent && !rival && !competingCalendarTopic && top.score >= 1.5 && currentTokens.length === 0) recommendedTargetId = top.id;
  }
  return {
    recommendedTargetId,
    candidates: ranked.slice(0, 8).map(({
      direct,
      sourceDistance,
      mentionDistance,
      ...r
    }) => r)
  };
}
export function contextualSuggestion(message, context = {}) {
  const change = detectScheduleChange(message);
  if (!change) return null;
  const ranking = rankTaskCandidates(message, context);
  // "move it to Monday" outside a work conversation may mean lunch. Only
  // propose when there is a possible work record or explicit deadline language.
  if (!ranking.candidates.length && !explicitDeadline.test(change.normalized)) return null;
  const social = change.normalized.match(/\b(?:lunch|dinner|coffee|breakfast|vacation|holiday)\b/)?.[0];
  if (social && !ranking.candidates.some(c => taskTokens(c.title + ' ' + c.source.text).includes(social))) return null;
  const matched = ranking.candidates.find(c => c.id === ranking.recommendedTargetId);
  return {
    kind: 'task_change',
    title: matched ? 'Reschedule: ' + matched.title.slice(0, 226) : 'Possible task deadline change',
    ownerId: null,
    dueAt: change.dueAt,
    reason: change.reason,
    changeType: 'deadline',
    ...ranking,
    resolution: matched ? 'suggested_match' : ranking.candidates.length ? 'ambiguous' : 'unresolved'
  };
}
