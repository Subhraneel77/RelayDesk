import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  ArrowRight,
  Bell,
  BookOpen,
  Check,
  ChevronDown,
  CircleAlert,
  ClipboardList,
  Clock,
  GitBranch,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { api, convoPath } from '../api.js';

export const formatDate = (value) =>
  value
    ? new Date(value).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })
    : 'No deadline';
const dateInput = (v) => {
  if (!v) return '';
  const d = new Date(v);
  return new Date(+d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
const isoDate = (v) => (v ? new Date(v).toISOString() : null);
const stateNames = {
  open: 'Open',
  in_progress: 'In progress',
  blocked: 'Blocked',
  completed: 'Completed',
};
const deadlineName = (d) =>
  d === 'overdue' ? 'Overdue' : d === 'due_soon' ? 'Due in 24h' : '';
const nameFor = (members, id) =>
  id ? members.find((m) => m.id === id)?.name || 'Former member' : 'Unassigned';

function useEscape(close) {
  useEffect(() => {
    const listener = (e) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, [close]);
}

function Source({ data, path, label = 'Original message' }) {
  const [original, setOriginal] = useState(null);
  const [error, setError] = useState('');
  async function load(e) {
    if (!e.currentTarget.open || original) return;
    try {
      const r = await api(path + '/source/' + data.id);
      setOriginal(r.source);
    } catch (e) {
      setError(e.message);
    }
  }
  const shown = original || data;
  return (
    <details className="intel-source" onToggle={load}>
      <summary>
        <BookOpen size={14} /> {label} · {data.senderName}
        <ChevronDown size={14} />
      </summary>
      <div>
        <p>{shown.text || '(File attachment without text)'}</p>
        <small>
          {formatDate(shown.createdAt)} · #{shown.id.slice(-8)}
        </small>
        {error && <small role="alert">{error}</small>}
      </div>
    </details>
  );
}
function EngineTag({ engine }) {
  return (
    <span className={'intel-engine ' + (engine === 'ollama' ? 'model' : '')}>
      {engine === 'ollama'
        ? 'Local LLM'
        : engine === 'manual'
          ? 'Manual capture'
          : 'Local ML + rules'}
    </span>
  );
}
function OwnerDue({ owner, setOwner, due, setDue, members, uid }) {
  return (
    <div className="intel-fields two">
      <label>
        Responsible person
        <select value={owner} onChange={(e) => setOwner(e.target.value)}>
          <option value="">Unassigned</option>
          {members.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
              {m.id === uid ? ' (you)' : ''}
            </option>
          ))}
          {owner && !members.some((m) => m.id === owner) && (
            <option value={owner}>Former member (choose again)</option>
          )}
        </select>
      </label>
      <label>
        Deadline (your local time)
        <input type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} />
      </label>
    </div>
  );
}

function ReviewCard({ r, path, members, uid, decisions, change }) {
  const [title, setTitle] = useState(r.title),
    [owner, setOwner] = useState(r.ownerId || ''),
    [due, setDue] = useState(dateInput(r.dueAt));
  const [prior, setPrior] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  async function save(action) {
    setBusy(true);
    setError('');
    try {
      await api(path + '/' + r.id + '/review', {
        method: 'POST',
        body: {
          revision: r.revision,
          action,
          ...(action === 'confirm'
            ? {
                title,
                ...(r.kind === 'task'
                  ? { ownerId: owner || null, dueAt: isoDate(due) }
                  : { supersedesId: prior || null }),
              }
            : {}),
        },
      });
      await change();
    } catch (e) {
      setError(e.message);
      if (e.status === 409) void change();
    } finally {
      setBusy(false);
    }
  }
  return (
    <article className="intel-card">
      <div className="intel-card-top">
        <span className={'intel-type ' + r.kind}>
          {r.kind === 'task' ? <ClipboardList size={15} /> : <GitBranch size={15} />}{' '}
          {r.kind === 'task' ? 'Suggested task' : 'Suggested decision'}
        </span>
        <EngineTag engine={r.engine} />
      </div>
      <p className="intel-reason">{r.reason}</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save('confirm');
        }}
      >
        <label>
          {r.kind === 'task' ? 'Task' : 'Decision'}
          <textarea
            aria-label={r.kind === 'task' ? 'Task title' : 'Decision title'}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={240}
            rows={2}
            required
          />
        </label>
        {r.kind === 'task' ? (
          <OwnerDue {...{ owner, setOwner, due, setDue, members, uid }} />
        ) : (
          <label>
            Replaces an earlier decision (optional)
            <select value={prior} onChange={(e) => setPrior(e.target.value)}>
              <option value="">New decision</option>
              {decisions
                .filter((d) => !d.superseded)
                .map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title}
                  </option>
                ))}
            </select>
          </label>
        )}
        <Source data={r.source} path={path} />
        {error && (
          <p className="intel-error" role="alert">
            {error}
          </p>
        )}
        <div className="intel-card-actions">
          <button
            type="button"
            className="intel-secondary"
            disabled={busy}
            onClick={() => save('dismiss')}
          >
            Dismiss
          </button>
          <button type="submit" className="primary" disabled={busy || !title.trim()}>
            <Check size={16} /> Confirm {r.kind}
          </button>
        </div>
      </form>
    </article>
  );
}
// Deadline proposals resolve references to an existing task rather than creating
// a duplicate. The displayed revision is pinned until the reviewer acknowledges
// any intervening edits; the server checks both revisions atomically.
function ChangeCard({r,path,members,tasks,suggestions,change}) {
  const valid = t => t && !t.unavailable && t.source &&
    (new Date(t.source.createdAt)<new Date(r.source.createdAt) ||
      (+new Date(t.source.createdAt)===+new Date(r.source.createdAt)&&t.source.id<r.source.id)) &&
    (t.status==='suggested'||(t.status==='confirmed'&&['open','in_progress','blocked'].includes(t.state)));
  const ranked=(r.candidates||[]).filter(valid);
  const known=new Map(ranked.map(c=>[c.id,c]));
  for(const t of [...tasks,...suggestions.filter(s=>s.kind==='task')])
    if(valid(t)&&!known.has(t.id)) known.set(t.id,t);
  const options=[...known.values()];
  const initial=known.get(r.recommendedTargetId);
  const [selectedId,setSelectedId]=useState(initial?.id||'');
  const [seenRevision,setSeenRevision]=useState(initial?.revision??null);
  const [due,setDue]=useState(dateInput(r.dueAt));
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const selected=known.get(selectedId);
  const stale=!!selected&&seenRevision!==selected.revision;
  const unchanged=!!selected?.dueAt&&!!due&&+new Date(due)===+new Date(selected.dueAt);
  function choose(id){
    setSelectedId(id);
    setSeenRevision(known.get(id)?.revision??null);
    setError('');
  }
  async function save(action){
    setBusy(true);setError('');
    try{
      await api(path+'/'+r.id+'/review',{method:'POST',body:{
        revision:r.revision,action,
        ...(action==='confirm'?{targetId:selected.id,targetRevision:seenRevision,dueAt:isoDate(due)}:{}),
      }});
      await change();
    }catch(e){setError(e.message);if(e.status===409)void change();}
    finally{setBusy(false);}
  }
  return <article className="intel-card" data-record-id={r.id}>
    <div className="intel-card-top">
      <span className="intel-type task"><Clock size={15}/> Proposed deadline change</span>
      <EngineTag engine={r.engine}/>
    </div>
    <h3>{r.title}</h3>
    <p className="intel-reason">{r.reason}</p>
    <div className="intel-record-meta"><b>Follow-up message — {r.source.senderName}</b><p>{r.source.text}</p><small>{formatDate(r.source.createdAt)}</small></div>
    <Source data={r.source} path={path} label="Open follow-up evidence"/>
    {r.resolution!=='suggested_match'&&<p className="intel-warning">Reference is ambiguous or unresolved. Choose the correct earlier task; nothing changes automatically.</p>}
    {r.reviewError&&<p className="intel-error" role="alert">{r.reviewError}</p>}
    {!!ranked.length&&<div className="intel-section-heading"><h3>Possible matches</h3><p>Ranked by task wording and earlier chat evidence, not a calibrated confidence score.</p></div>}
    {ranked.slice(0,5).map(c=><div key={c.id} className="intel-record-meta">
      <b>{c.title}</b><p className="intel-meta">{c.status==='suggested'?'Unconfirmed draft':stateNames[c.state]||c.state} · {nameFor(members,c.ownerId)} · {formatDate(c.dueAt)}</p>
      {c.id===r.recommendedTargetId&&<small>Recommended match · </small>}
      {c.id===r.modelTargetId&&<small>Model-suggested link · </small>}
      <small>{(c.reasons||[]).join(' ')||'Existing task; no strong textual link.'}</small>
      <p>{c.source.text.slice(0,220)}{c.source.text.length>220?'…':''}</p>
      <button className="intel-secondary" type="button" onClick={()=>choose(c.id)}>{selectedId===c.id?'Selected — review again':'Choose this task'}</button>
    </div>)}
    <form onSubmit={e=>{e.preventDefault();if(!stale&&selected&&due&&!unchanged)void save('confirm');}}>
      <label>Task to reschedule<select aria-label="Task to reschedule" required value={selectedId} onChange={e=>choose(e.target.value)}>
        <option value="">Select an earlier task</option>
        {options.map(c=><option key={c.id} value={c.id}>{c.title} ({c.status==='suggested'?'draft':stateNames[c.state]||'open'})</option>)}
      </select></label>
      {selected&&<>
        <div className="intel-fields two">
          <div className="intel-record-meta"><small>Current deadline</small><p><b>{formatDate(selected.dueAt)}</b></p></div>
          <label>Proposed deadline (your local time)<input aria-label="Proposed deadline" type="datetime-local" value={due} required onChange={e=>setDue(e.target.value)}/></label>
        </div>
        {!!selected.originalDueAt&&+new Date(selected.originalDueAt)!==+new Date(selected.dueAt||0)&&
          <p className="intel-warning">When this proposal was detected, the deadline was {formatDate(selected.originalDueAt)}.</p>}
        <Source data={selected.source} path={path} label="Original task evidence"/>
        {(selected.evidence||[]).map(e=><Source key={e.id} data={e} path={path} label="Intervening discussion"/>)}
        {selected.status==='suggested'&&<p className="intel-note">The original task is still a draft. Confirming this change edits its deadline but does not confirm the task itself.</p>}
      </>}
      {!selected&&<label>Proposed deadline (your local time)<input aria-label="Proposed deadline" type="datetime-local" value={due} required onChange={e=>setDue(e.target.value)}/></label>}
      {!r.dueAt&&<p className="intel-warning">The message did not specify one unambiguous date/time. Enter it manually.</p>}
      {stale&&<div className="intel-warning">The task changed since you selected it. Verify the current details before proceeding. <button type="button" className="intel-secondary" onClick={()=>choose(selected.id)}>Use current revision</button></div>}
      {selectedId&&!selected&&<p className="intel-warning">The previously selected task is no longer available. Choose another or dismiss.</p>}
      {unchanged&&<p className="intel-warning">The proposed deadline is already the current deadline.</p>}
      {error&&<p className="intel-error" role="alert">{error}</p>}
      <div className="intel-card-actions">
        <button type="button" className="intel-secondary" disabled={busy} onClick={()=>save('dismiss')}>Dismiss</button>
        <button type="submit" className="primary" disabled={busy||!selected||!due||stale||unchanged}><Check size={16}/> Confirm deadline change</button>
      </div>
    </form>
  </article>;
}
function TaskCard({ r, path, members, uid, change }) {
  const [edit, setEdit] = useState(false),
    [title, setTitle] = useState(r.title),
    [owner, setOwner] = useState(r.ownerId || ''),
    [due, setDue] = useState(dateInput(r.dueAt));
  const [state, setState] = useState(r.state),
    [blocker, setBlocker] = useState(r.blocker || ''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  async function save(next = state, current = false) {
    setBusy(true);
    setError('');
    try {
      await api(path + '/' + r.id + '/task', {
        method: 'PATCH',
        body: {
          revision: r.revision,
          title: current ? r.title : title,
          ownerId: current ? r.ownerId : owner || null,
          dueAt: current ? r.dueAt : isoDate(due),
          state: next,
          blocker: current ? r.blocker || '' : blocker,
        },
      });
      setEdit(false);
      await change();
    } catch (e) {
      setError(e.message);
      if (e.status === 409) void change();
    } finally {
      setBusy(false);
    }
  }
  return (
    <article className="intel-card" data-record-id={r.id}>
      <div className="intel-card-top">
        <span className={'intel-state ' + r.state}>{stateNames[r.state]}</span>
        {r.deadline && (
          <span className={'intel-deadline ' + r.deadline}>
            <Clock size={14} />
            {deadlineName(r.deadline)}
          </span>
        )}
      </div>
      {edit ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <label>
            Task
            <textarea
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
              maxLength={240}
              rows={2}
            />
          </label>
          <OwnerDue {...{ owner, setOwner, due, setDue, members, uid }} />
          <label>
            Status
            <select aria-label="Status" value={state} onChange={(e) => setState(e.target.value)}>
              {Object.entries(stateNames).map(([v, n]) => (
                <option value={v} key={v}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          {state === 'blocked' && (
            <label>
              What's blocking this?
              <textarea
                aria-label="What's blocking this?"
                value={blocker}
                onChange={(e) => setBlocker(e.target.value)}
                maxLength={500}
                required
              />
            </label>
          )}
          <div className="intel-card-actions">
            <button
              type="button"
              className="intel-secondary"
              onClick={() => {
                setTitle(r.title);
                setOwner(r.ownerId || '');
                setDue(dateInput(r.dueAt));
                setState(r.state);
                setBlocker(r.blocker || '');
                setEdit(false);
              }}
            >
              Cancel
            </button>
            <button className="primary" disabled={busy}>
              Save changes
            </button>
          </div>
        </form>
      ) : (
        <>
          <h3>{r.title}</h3>
          <div className="intel-meta">
            <span>{nameFor(members, r.ownerId)}</span>
            <span>{formatDate(r.dueAt)}</span>
          </div>
          {r.blocker && (
            <div className="intel-blocker">
              <CircleAlert size={16} />
              {r.blocker}
            </div>
          )}
          {r.completedAt && (
            <p className="intel-reason">
              Completed by {nameFor(members, r.completedBy)} · {formatDate(r.completedAt)}
            </p>
          )}
          <div className="intel-card-actions">
            <button className="intel-secondary" onClick={() => setEdit(true)} disabled={busy}>
              Edit
            </button>
            <button
              className="intel-secondary"
              disabled={busy}
              onClick={() => save(r.state === 'completed' ? 'open' : 'completed', true)}
            >
              {r.state === 'completed' ? (
                'Reopen'
              ) : (
                <>
                  <Check size={15} /> Complete
                </>
              )}
            </button>
          </div>
        </>
      )}
      {error && (
        <p className="intel-error" role="alert">
          {error}
        </p>
      )}
      <Source data={r.source} path={path} />
      <details className="intel-audit">
        <summary>Change history ({r.history.length})</summary>
        {r.history
          .slice()
          .reverse()
          .map((h, i) => (
            <div key={i}>
              {h.action} · {nameFor(members, h.actorId)} <small>{formatDate(h.at)}</small>
              {h.action==='deadline rescheduled'&&<><p>{formatDate(h.changes.previousDueAt)} → {formatDate(h.changes.dueAt)}</p>
                {h.changes.source&&<Source data={h.changes.source} path={path} label="Change evidence"/>}</>}
            </div>
          ))}
      </details>
    </article>
  );
}
function DecisionCard({ r, path, decisions, members }) {
  const prior = decisions.find((d) => d.id === r.supersedesId);
  const next = decisions.find((d) => d.supersedesId === r.id);
  return (
    <article className={'intel-card decision-card ' + (r.superseded ? 'superseded' : '')}>
      <div className="intel-card-top">
        <span className={'intel-state ' + (r.superseded ? 'completed' : 'open')}>
          {r.superseded ? 'Superseded' : 'Current decision'}
        </span>
        <EngineTag engine={r.engine} />
      </div>
      <h3>{r.title}</h3>
      <p className="intel-meta">
        Confirmed by {nameFor(members, r.confirmedBy)} · {formatDate(r.confirmedAt)}
      </p>
      {r.supersedesId && (
        <p className="intel-line">
          <GitBranch size={15} /> Replaces: {prior?.title || 'Earlier recorded decision'}
        </p>
      )}
      {next && (
        <p className="intel-line">
          <ArrowRight size={15} /> Replaced by: {next.title}
        </p>
      )}
      <Source data={r.source} path={path} />
    </article>
  );
}
function Memory({ path }) {
  const [question, setQuestion] = useState(''),
    [result, setResult] = useState(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  async function ask(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setResult(null);
    try {
      setResult(await api(path + '/ask', { method: 'POST', body: { question } }));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="memory-section">
      <div className="memory-intro">
        <BookOpen size={28} />
        <h3>Ask your project memory</h3>
        <p>
          Search this conversation's history and recorded decisions. Every result includes its
          original message.
        </p>
      </div>
      <form className="intel-ask" onSubmit={ask}>
        <textarea
          aria-label="Ask project memory"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="What did we decide about the release?"
          rows={2}
          maxLength={500}
          required
        />
        <button className="primary" disabled={busy || question.trim().length < 3}>
          <Search size={16} />
          {busy ? 'Looking for evidence…' : 'Ask memory'}
        </button>
      </form>
      <div className="intel-examples">
        {[
          'What are the pending tasks?',
          'What did we decide?',
          'What did we discuss yesterday?',
        ].map((q) => (
          <button key={q} className="intel-secondary" onClick={() => setQuestion(q)}>
            {q}
          </button>
        ))}
      </div>
      {error && (
        <p className="intel-error" role="alert">
          {error}
        </p>
      )}
      {result && (
        <div className="memory-answer">
          <div className="intel-card-top">
            <h3>Answer</h3>
            <EngineTag engine={result.engine} />
          </div>
          {result.degraded && (
            <p className="intel-warning">
              Model unavailable or its answer was invalid. Showing local evidence instead.
            </p>
          )}
          <p className="answer-text">{result.answer}</p>
          <p className="intel-reason">
            {result.scope} · {result.searched} messages checked. Results may be incomplete.
          </p>
          {result.sources.map((s, i) => (
            <article className="intel-evidence" key={s.id}>
              <div className="intel-card-top">
                <b>
                  {i + 1}. {s.senderName}
                </b>
                <small>{formatDate(s.createdAt)}</small>
              </div>
              <p>{s.text}</p>
              {s.records?.map((r, j) => (
                <div className="intel-record-meta" key={j}>
                  {r.kind === 'decision' ? 'Decision' : r.kind==='task_change'?'Deadline change':'Task'} ·{' '}
                  {r.superseded
                    ? 'Superseded'
                    : r.status === 'suggested'
                      ? 'Awaiting review'
                      : stateNames[r.state] || r.status || r.state}{' '}
                  · {r.title}
                  {r.owner ? ' · ' + r.owner : ''}
                  {r.dueAt ? ' · Deadline: '+formatDate(r.dueAt) : ''}
                </div>
              ))}
              <Source data={s} path={path} />
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
const empty = (text) => (
  <div className="intel-empty">
    <Check size={22} />
    <p>{text}</p>
  </div>
);

export function Intelligence({ conversation, user, signal, close, initialTab = 'overview' }) {
  const [tab, setTab] = useState(initialTab),
    [data, setData] = useState(null),
    [error, setError] = useState(''),
    [loading, setLoading] = useState(false),
    [taskFilter, setTaskFilter] = useState('active');
  const path = convoPath(conversation.id) + '/intelligence';
  const fetchId = useRef(0);
  const refresh = useCallback(async () => {
    const version = ++fetchId.current;
    setLoading(true);
    try {
      const r = await api(path);
      if (version === fetchId.current) {
        setData(r);
        setError('');
      }
    } catch (e) {
      if (version === fetchId.current) {
        setError(e.message);
        if (e.status === 403) setData(null);
      }
    } finally {
      if (version === fetchId.current) setLoading(false);
    }
  }, [path]);
  useEffect(() => {
    void refresh();
    const timer = setInterval(refresh, 5000);
    return () => {
      clearInterval(timer);
      fetchId.current++;
    };
  }, [refresh, signal]);
  useEscape(close);
  const m = data?.metrics;
  const members = conversation.members;
  const reviewCount = m?.suggestions || 0;
  const tabs = [
    ['overview', 'Overview'],
    ['review', 'Review' + (reviewCount ? ' · ' + reviewCount : '')],
    ['tasks', 'Tasks'],
    ['decisions', 'Decisions'],
    ['memory', 'Memory'],
  ];
  return (
    <div
      className="modal-backdrop intel-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <section
        className="intel-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Project intelligence"
      >
        <header className="intel-header">
          <div className="intel-header-icon">
            <Sparkles size={26} />
          </div>
          <div>
            <h2>Project intelligence</h2>
            <p>
              {conversation.name ||
                members.find((m) => m.id !== user.id)?.name ||
                'Conversation'}
            </p>
          </div>
          <button className="icon-btn" onClick={close} aria-label="Close intelligence">
            <X size={23} />
          </button>
        </header>
        <div className="intel-provider">
          <span className="intel-provider-dot" />
          {data
            ? data.provider.configured === 'ollama'
              ? 'Ollama · ' + data.provider.model
              : 'Local ML + evidence search'
            : 'Connecting…'}
          {data?.provider.degraded && (
            <span className="intel-warning">Recent scan used fallback</span>
          )}
          {data?.unprocessed > 0 && <span>Scanning {data.unprocessed} messages</span>}
          <button className="icon-btn" aria-label="Refresh intelligence" onClick={refresh}>
            <RefreshCw size={17} className={loading ? 'intel-spinning' : ''} />
          </button>
        </div>
        <nav className="intel-tabs" aria-label="Intelligence sections">
          {tabs.map(([v, n]) => (
            <button
              key={v}
              className={tab === v ? 'active' : ''}
              onClick={() => setTab(v)}
              aria-current={tab === v ? 'page' : undefined}
            >
              {n}
            </button>
          ))}
        </nav>
        <div className="intel-body">
          {error && (
            <p className="intel-error" role="alert">
              {error}
            </p>
          )}
          {!data && tab !== 'memory' && (
            <p className="intel-reason">
              {loading ? 'Loading project intelligence…' : 'No dashboard available.'}
            </p>
          )}
          {data && tab === 'overview' && (
            <>
              <div className="intel-hero">
                <div>
                  <h3>From conversation to progress.</h3>
                  <p>
                    Approve drafts, keep decisions traceable and catch work before it slips.
                  </p>
                </div>
                <button className="primary" onClick={() => setTab('review')}>
                  Review drafts <ArrowRight size={17} />
                </button>
              </div>
              <div className="intel-metrics">
                {[
                  ['Needs review', m.suggestions, 'review', ''],
                  ['Open work', m.open + m.inProgress + m.blocked, 'tasks', ''],
                  ['Overdue', m.overdue, 'tasks', 'danger'],
                  ['Due in 24h', m.dueSoon, 'tasks', 'warn'],
                  ['Blocked', m.blocked, 'tasks', 'warn'],
                  ['Completed', m.completed, 'tasks', 'good'],
                  ['Unassigned', m.unassigned, 'tasks', ''],
                  ['Current decisions', m.decisions, 'decisions', ''],
                ].map(([label, n, target, color]) => (
                  <button
                    key={label}
                    className={'intel-metric ' + color}
                    onClick={() => {
                      setTaskFilter(
                        {
                          Completed: 'completed',
                          Overdue: 'overdue',
                          'Due in 24h': 'due_soon',
                          Blocked: 'blocked',
                          Unassigned: 'unassigned',
                        }[label] || 'active',
                      );
                      setTab(target);
                    }}
                  >
                    <b>{n}</b>
                    <span>{label}</span>
                  </button>
                ))}
              </div>
              <div className="intel-overview-section">
                <h3>Needs attention</h3>
                {data.tasks
                  .filter(
                    (r) =>
                      r.state !== 'completed' &&
                      (r.deadline ||
                        r.state === 'blocked' ||
                        !r.ownerId ||
                        !members.some((mem) => mem.id === r.ownerId)),
                  )
                  .slice(0, 6)
                  .map((r) => (
                    <button
                      className="intel-attention-row"
                      key={r.id}
                      onClick={() => {
                        setTaskFilter(
                          r.deadline || (r.state === 'blocked' ? 'blocked' : 'unassigned'),
                        );
                        setTab('tasks');
                      }}
                    >
                      <span>
                        <b>{r.title}</b>
                        <small>
                          {nameFor(members, r.ownerId)} · {formatDate(r.dueAt)}
                        </small>
                      </span>
                      <span className={'intel-deadline ' + (r.deadline || '')}>
                        {deadlineName(r.deadline) ||
                          (r.state === 'blocked' ? 'Blocked' : 'Unassigned')}
                      </span>
                    </button>
                  ))}
                {!m.overdue &&
                  !m.dueSoon &&
                  !m.blocked &&
                  !m.unassigned &&
                  empty('No urgent tracked tasks.')}
              </div>
              <div className="intel-note">
                Existing chat actions: {m.legacyOpen} open · {m.legacyResolved} resolved. These
                remain in Conversation details; intelligence tasks have their own ownership and
                deadlines.
              </div>
            </>
          )}
          {data && tab === 'review' && (
            <>
              <div className="intel-section-heading">
                <h3>Review suggestions</h3>
                <p>
                  Drafts are never assigned or confirmed automatically. Edit the details before
                  accepting.
                </p>
              </div>
              {data.suggestions.length
                ? data.suggestions.map((r) => r.kind==='task_change'? (
                    <ChangeCard key={r.id+':'+r.revision} {...{r,path,members,tasks:data.tasks,suggestions:data.suggestions,change:refresh}}/>
                  ) : (
                    <ReviewCard
                      key={r.id + ':' + r.revision}
                      {...{
                        r,
                        path,
                        members,
                        uid: user.id,
                        decisions: data.decisions,
                        change: refresh,
                      }}
                    />
                  ))
                : empty(
                    data.unprocessed
                      ? 'Scanning recent messages…'
                      : 'No drafts awaiting review. New commitments will appear automatically.',
                  )}
            </>
          )}
          {data && tab === 'tasks' && (
            <>
              <div className="intel-section-heading">
                <h3>Tracked work</h3>
                <p>Manage ownership, deadlines and blockers with traceable updates.</p>
              </div>
              <div className="intel-filters">
                {[
                  ['active', 'Active'],
                  ['mine', 'Mine'],
                  ['overdue', 'Overdue'],
                  ['due_soon', 'Due soon'],
                  ['blocked', 'Blocked'],
                  ['unassigned', 'Unassigned'],
                  ['completed', 'Completed'],
                  ['all', 'All'],
                ].map(([v, n]) => (
                  <button
                    className={taskFilter === v ? 'active' : ''}
                    key={v}
                    onClick={() => setTaskFilter(v)}
                  >
                    {n}
                  </button>
                ))}
              </div>
              {(() => {
                const list = data.tasks.filter(
                  (r) =>
                    taskFilter === 'all' ||
                    (taskFilter === 'mine'
                      ? r.ownerId === user.id && r.state !== 'completed'
                      : taskFilter === 'completed'
                        ? r.state === 'completed'
                        : taskFilter === 'overdue' || taskFilter === 'due_soon'
                          ? r.deadline === taskFilter
                          : taskFilter === 'blocked'
                            ? r.state === 'blocked'
                            : taskFilter === 'unassigned'
                              ? r.state !== 'completed' &&
                                (!r.ownerId || !members.some((mem) => mem.id === r.ownerId))
                              : r.state !== 'completed'),
                );
                return list.length
                  ? list.map((r) => (
                      <TaskCard
                        key={r.id + ':' + r.revision}
                        {...{ r, path, members, uid: user.id, change: refresh }}
                      />
                    ))
                  : empty('No tasks in this view. Confirm a suggestion to get started.');
              })()}
            </>
          )}
          {data && tab === 'decisions' && (
            <>
              <div className="intel-section-heading">
                <h3>Decision ledger</h3>
                <p>
                  Keep the original evidence. Confirm a new decision as a revision to mark an
                  earlier one superseded.
                </p>
              </div>
              {data.decisions.length
                ? data.decisions.map((r) => (
                    <DecisionCard
                      key={r.id}
                      {...{ r, path, members, decisions: data.decisions }}
                    />
                  ))
                : empty('No confirmed decisions yet.')}
            </>
          )}
          {tab === 'memory' && <Memory path={path} />}
          {data &&
            (m.suggestions > 100 ||
              m.open + m.inProgress + m.blocked + m.completed > 150 ||
              data.decisions.length >= 100) && (
              <div className="intel-note">
                This view shows a bounded list of recent records; counts include all stored
                records.
              </div>
            )}
        </div>
      </section>
    </div>
  );
}

export function Reminders({ items, error, conversationName, choose, close, refresh }) {
  useEscape(close);
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <section
        className="intel-modal reminder-modal"
        role="dialog"
        aria-modal="true"
        aria-label="My reminders"
      >
        <header className="intel-header">
          <div className="intel-header-icon">
            <Bell size={24} />
          </div>
          <div>
            <h2>My reminders</h2>
            <p>Assigned tasks due within 24 hours or overdue</p>
          </div>
          <button className="icon-btn" aria-label="Close reminders" onClick={close}>
            <X size={22} />
          </button>
        </header>
        <div className="intel-body">
          <button className="intel-secondary" onClick={refresh}>
            <RefreshCw size={14} /> Refresh
          </button>
          {error && (
            <p className="intel-error" role="alert">
              {error}
            </p>
          )}
          {items.length
            ? items.map((r) => (
                <button
                  className="intel-attention-row"
                  key={r.id}
                  onClick={() => choose(r.conversationId)}
                >
                  <span>
                    <b>{r.title}</b>
                    <small>
                      {conversationName(r.conversationId)} · {formatDate(r.dueAt)}
                    </small>
                  </span>
                  <span className={'intel-deadline ' + r.deadline}>
                    {deadlineName(r.deadline)} <ArrowRight size={14} />
                  </span>
                </button>
              ))
            : empty('No approaching or overdue assigned tasks.')}
          <p className="intel-note">
            Automatically refreshed while RelayDesk is open. No external push notifications are
            sent.
          </p>
        </div>
      </section>
    </div>
  );
}
