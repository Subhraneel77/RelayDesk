import React, { useCallback, useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import {
  ArrowLeft,
  Bell,
  Sparkles,
  Clock3,
  FileText,
  Info,
  LogOut,
  MessageCircle,
  MessageSquarePlus,
  Paperclip,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Send,
  Users,
  Wifi,
  WifiOff,
  X,
  Zap,
} from 'lucide-react';
import { api, convoPath } from './api.js';
import {
  conversationName,
  dayLabel,
  mergeMessages,
  preview,
  sortConversations,
  timeLabel,
} from './model.js';
import { useOutbox } from './useOutbox.js';
import Avatar from './components/Avatar.jsx';
import Message from './components/Message.jsx';
import NewConversation from './components/NewConversation.jsx';
import MemberPanel from './components/MemberPanel.jsx';
import { Intelligence, Reminders } from './components/Intelligence.jsx';

export default function Workspace({ user, logout }) {
  const [socket, setSocket] = useState(null);
  const [connected, setConnected] = useState(false);
  const [conversations, setConversations] = useState([]);
  const [active, setActive] = useState(null);
  const [byConversation, setByConversation] = useState({});
  const [cursor, setCursor] = useState(null);
  const [loading, setLoading] = useState(false);
  const [online, setOnline] = useState(new Set());
  const [typing, setTyping] = useState({});
  const [actions, setActions] = useState([]);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [modal, setModal] = useState(null);
  const [panel, setPanel] = useState(() => window.innerWidth > 920);
  const [mobileChat, setMobileChat] = useState(false);
  const [draft, setDraft] = useState('');
  const [kind, setKind] = useState('text');
  const [file, setFile] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const [intelTab, setIntelTab] = useState(null);
  const [intelSignal, setIntelSignal] = useState(0);
  const [reminderOpen, setReminderOpen] = useState(false);
  const [reminders, setReminders] = useState([]);
  const [reminderError, setReminderError] = useState('');
  const [reviewCount, setReviewCount] = useState(0);
  const [focus, setFocus] = useState(document.hasFocus() && !document.hidden);
  const scroll = useRef(null);
  const inputRef = useRef(null);
  const activeRef = useRef(active);
  activeRef.current = active;
  const convRef = useRef(conversations);
  convRef.current = conversations;
  const preserve = useRef(null);
  const typeTimer = useRef(null);
  const lastTyped = useRef(0);
  const receiptInFlight = useRef(new Set());
  const fileInput = useRef(null);
  const selected = conversations.find((c) => c.id === active);
  const items = byConversation[active] || [];
  const name = selected && conversationName(selected, user.id);

  const refresh = useCallback(async () => {
    try {
      const r = await api('/conversations');
      setConversations(sortConversations(r.conversations));
      setActive((current) =>
        r.conversations.some((c) => c.id === current)
          ? current
          : sortConversations(r.conversations)[0]?.id || null,
      );
    } catch (e) {
      setError(e.message);
    }
  }, []);
  const refreshReminders = useCallback(async () => {
    try {
      const r = await api('/intelligence/reminders');
      setReminders(r.reminders);
      setReminderError('');
    } catch (e) {
      setReminderError(e.message);
    }
  }, []);
  useEffect(() => {
    void refreshReminders();
    const timer = setInterval(refreshReminders, 15000);
    return () => clearInterval(timer);
  }, [refreshReminders]);
  useEffect(() => {
    if (!active) {
      setReviewCount(0);
      return;
    }
    let cancelled = false;
    const fetchCount = () =>
      api(convoPath(active) + '/intelligence/summary')
        .then((r) => {
          if (!cancelled) setReviewCount(r.suggestions);
        })
        .catch(() => {});
    void fetchCount();
    const t = setInterval(fetchCount, 15000);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, [active, intelSignal, connected]);
  const refreshActions = useCallback(async (id) => {
    if (!id) return;
    try {
      const r = await api(convoPath(id) + '/actions');
      if (activeRef.current === id) setActions(r.actions);
    } catch (e) {
      if (activeRef.current === id && e.status !== 403) setError(e.message);
    }
  }, []);
  const refreshPresence = useCallback(async () => {
    const ids = [...new Set(convRef.current.flatMap((c) => c.members.map((m) => m.id)))].slice(
      0,
      500,
    );
    if (!ids.length) return setOnline(new Set());
    try {
      const r = await api('/presence', { method: 'POST', body: { ids } });
      setOnline(new Set(r.online));
    } catch {}
  }, []);
  const accept = useCallback(
    (message) => {
      setByConversation((state) => ({
        ...state,
        [message.conversationId]: mergeMessages(state[message.conversationId] || [], [
          message,
        ]),
      }));
      setConversations((state) =>
        sortConversations(
          state.map((c) =>
            c.id === message.conversationId && (!c.latest || message.id >= c.latest.id)
              ? { ...c, latest: message }
              : c,
          ),
        ),
      );
      if (!convRef.current.some((c) => c.id === message.conversationId)) void refresh();
      if (message.kind === 'action' && activeRef.current === message.conversationId)
        void refreshActions(message.conversationId);
    },
    [refresh, refreshActions],
  );
  const outbox = useOutbox(user.id, socket, connected, accept);

  const receipt = useCallback(
    async (id, list, state) => {
      const targets = list.filter(
        (m) =>
          m.senderId !== user.id &&
          !(state === 'read' ? m.readBy : m.deliveredBy)?.includes(user.id),
      );
      const unique = targets.filter((m) => !receiptInFlight.current.has(state + m.id));
      if (!unique.length) return;
      const batch = unique.slice(0, 50);
      batch.forEach((m) => receiptInFlight.current.add(state + m.id));
      try {
        await api(convoPath(id) + '/receipts', {
          method: 'POST',
          body: { ids: batch.map((m) => m.id), state },
        });
      } catch {
      } finally {
        batch.forEach((m) => receiptInFlight.current.delete(state + m.id));
      }
    },
    [user.id],
  );

  useEffect(() => {
    const client = io({
      transports: ['websocket'],
      reconnectionDelayMax: 5000,
      autoConnect: false,
    });
    setSocket(client);
    client.on('connect', () => {
      setConnected(true);
      void refresh();
      void refreshPresence();
    });
    client.on('disconnect', () => setConnected(false));
    client.on('connect_error', (e) => {
      setConnected(false);
      if (e.message === 'Unauthorized') window.dispatchEvent(new Event('relay:expired'));
    });
    client.on('conversation:changed', async ({ conversationId }) => {
      await refresh();
      void refreshReminders();
      if (activeRef.current === conversationId) void refreshActions(conversationId);
    });
    client.on('presence:changed', () => void refreshPresence());
    client.on('intelligence:changed', ({ conversationId }) => {
      if (activeRef.current === conversationId) setIntelSignal((x) => x + 1);
      void refreshReminders();
    });
    client.on('message:new', (m) => {
      accept(m);
      void receipt(m.conversationId, [m], 'delivered');
    });
    client.on('message:updated', (m) => {
      setByConversation((old) =>
        old[m.conversationId]?.some((x) => x.id === m.id)
          ? { ...old, [m.conversationId]: mergeMessages(old[m.conversationId], [m]) }
          : old,
      );
      if (m.kind === 'action' && activeRef.current === m.conversationId)
        void refreshActions(m.conversationId);
    });
    client.on('typing:update', (e) =>
      setTyping((prev) => ({
        ...prev,
        [e.conversationId]: {
          ...(prev[e.conversationId] || {}),
          [e.userId]: e.typing ? Date.now() + 3500 : 0,
        },
      })),
    );
    client.connect();
    void refresh();
    return () => {
      client.disconnect();
    };
  }, [accept, receipt, refresh, refreshActions, refreshPresence, refreshReminders]);
  useEffect(() => {
    const timer = setInterval(() => {
      void refreshPresence();
      setTyping((t) => ({ ...t }));
    }, 5000);
    const update = () => setFocus(document.hasFocus() && !document.hidden);
    window.addEventListener('focus', update);
    window.addEventListener('blur', update);
    document.addEventListener('visibilitychange', update);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', update);
      window.removeEventListener('blur', update);
      document.removeEventListener('visibilitychange', update);
    };
  }, [refreshPresence]);
  useEffect(() => {
    void refreshPresence();
  }, [conversations.length, refreshPresence]);
  useEffect(() => {
    setDraft('');
    setKind('text');
    setFile(null);
    setReviewCount(0);
    setActions([]);
    setError('');
    setCursor(null);
    if (typeTimer.current) clearTimeout(typeTimer.current);
  }, [active]);
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    setLoading(true);
    api(convoPath(active) + '/messages')
      .then((r) => {
        if (cancelled) return;
        setByConversation((old) => ({
          ...old,
          [active]: mergeMessages(old[active] || [], r.items),
        }));
        setCursor(r.nextCursor);
        void receipt(active, r.items, 'delivered');
      })
      .catch((e) => {
        if (!cancelled) setError(e.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    void refreshActions(active);
    return () => {
      cancelled = true;
    };
  }, [active, connected, receipt, refreshActions]);

  useEffect(() => {
    if (active && focus && connected && (window.innerWidth > 650 || mobileChat))
      void receipt(active, items, 'read');
  }, [active, items, focus, connected, receipt, mobileChat]);
  useEffect(() => {
    if (!scroll.current) return;
    if (preserve.current) {
      const old = preserve.current;
      scroll.current.scrollTop = old.top + (scroll.current.scrollHeight - old.height);
      preserve.current = null;
    } else scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [active, items.length, outbox.queue.length]);

  async function older() {
    if (!cursor || loading || !active) return;
    setLoading(true);
    try {
      const r = await api(convoPath(active) + '/messages?before=' + cursor);
      if (activeRef.current !== active) return;
      preserve.current = {
        top: scroll.current.scrollTop,
        height: scroll.current.scrollHeight,
      };
      setByConversation((old) => ({
        ...old,
        [active]: mergeMessages(old[active] || [], r.items),
      }));
      setCursor(r.nextCursor);
      void receipt(active, r.items, 'delivered');
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }
  function changeDraft(v) {
    setDraft(v);
    if (!active || !socket?.connected) return;
    if (Date.now() - lastTyped.current > 800) {
      socket.emit('typing:set', { conversationId: active, typing: true });
      lastTyped.current = Date.now();
    }
    clearTimeout(typeTimer.current);
    typeTimer.current = setTimeout(
      () => socket.emit('typing:set', { conversationId: active, typing: false }),
      1200,
    );
  }
  async function submit(e) {
    e.preventDefault();
    if (uploading || !active || (!draft.trim() && !file)) return;
    if (file) {
      if (!connected) return setError('Reconnect before uploading a file.');
      setUploading(true);
      setError('');
      const form = new FormData();
      form.append('file', file.value);
      form.append('text', draft.trim());
      form.append('clientId', file.clientId);
      try {
        const r = await api(convoPath(active) + '/files', { method: 'POST', body: form });
        accept(r.message);
        if (activeRef.current === active) {
          setFile(null);
          setDraft('');
          setKind('text');
        }
      } catch (e) {
        setError(e.message);
      } finally {
        setUploading(false);
      }
    } else {
      outbox.enqueue(active, draft.trim(), kind);
      setDraft('');
      setKind('text');
    }
    socket?.emit('typing:set', { conversationId: active, typing: false });
    clearTimeout(typeTimer.current);
  }
  async function resolve(m) {
    try {
      const r = await api(convoPath(m.conversationId) + '/actions/' + m.id + '/resolve', {
        method: 'POST',
      });
      accept(r.message);
    } catch (e) {
      setError(e.message);
    }
  }
  async function capture(m, kind) {
    try {
      const { record } = await api(convoPath(m.conversationId) + '/intelligence/capture', {
        method: 'POST',
        body: { messageId: m.id, kind },
      });
      if (activeRef.current === m.conversationId) {
        if (record.status === 'dismissed')
          return setError(
            'This message was already reviewed and dismissed as a ' + kind + '.',
          );
        setIntelTab(
          record.status === 'confirmed' ? (kind === 'task' ? 'tasks' : 'decisions') : 'review',
        );
        setIntelSignal((x) => x + 1);
      }
    } catch (e) {
      setError(e.message);
    }
  }
  function choose(id) {
    setActive(id);
    setMobileChat(true);
  }
  function created(c) {
    setConversations((old) => sortConversations([...old.filter((x) => x.id !== c.id), c]));
    choose(c.id);
    setModal(null);
    void refresh();
  }
  const visible = conversations.filter(
    (c) =>
      (filter === 'all' || c.kind === filter) &&
      conversationName(c, user.id).toLowerCase().includes(query.toLowerCase()),
  );
  const peer = selected?.kind === 'direct' && selected.members.find((m) => m.id !== user.id);
  const typingNames =
    selected?.members
      .filter((m) => m.id !== user.id && (typing[active]?.[m.id] || 0) > Date.now())
      .map((m) => m.name) || [];
  const queued = outbox.queue.filter(
    (x) =>
      x.conversationId === active &&
      !items.some((m) => m.clientId === x.clientId && m.senderId === user.id),
  );

  return (
    <div className={`workspace ${mobileChat ? 'mobile-chat' : ''}`}>
      <aside className="rail">
        <div className="rail-top">
          <div className="brand">
            <div className="brand-logo">
              <Radio size={23} />
            </div>{' '}
            RelayDesk<span>.</span>
          </div>
          <div className="workspace-label">
            <div className="workspace-icon">R</div>
            <div>
              <b>My workspace</b>
              <small>{connected ? 'Connected' : 'Reconnecting'}</small>
            </div>
            <span className={connected ? 'live-dot' : 'offline-dot'} />
          </div>
        </div>
        <div className="rail-head">
          <div>
            <p className="eyebrow">MESSAGING</p>
            <h2>Conversations</h2>
          </div>
          <button
            title="New conversation"
            aria-label="New conversation"
            className="rail-add"
            onClick={() => setModal('direct')}
          >
            <MessageSquarePlus size={18} />
          </button>
        </div>
        <div className="rail-search">
          <Search size={17} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search conversations"
          />
        </div>
        <div className="tabs">
          {[
            ['all', 'All'],
            ['direct', 'Direct'],
            ['group', 'Groups'],
          ].map(([value, label]) => (
            <button
              key={value}
              className={filter === value ? 'selected' : ''}
              onClick={() => setFilter(value)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="conversation-list">
          {visible.length ? (
            visible.map((c) => {
              const title = conversationName(c, user.id);
              const other = c.members.find((m) => m.id !== user.id);
              return (
                <button
                  key={c.id}
                  onClick={() => choose(c.id)}
                  className={`conversation ${active === c.id ? 'active' : ''}`}
                >
                  <Avatar
                    name={title}
                    group={c.kind === 'group'}
                    online={c.kind === 'direct' && online.has(other?.id)}
                  />
                  <span className="conversation-copy">
                    <span>
                      <b>{title}</b>
                      {c.latest && <small>{timeLabel(c.latest.createdAt)}</small>}
                    </span>
                    <span className="conversation-preview">{preview(c.latest)}</span>
                  </span>
                </button>
              );
            })
          ) : (
            <div className="rail-empty">
              No conversations yet.
              <br />
              Start by messaging a teammate.
            </div>
          )}
        </div>
        <button
          className="rail-reminders"
          onClick={() => {
            setReminderOpen(true);
            void refreshReminders();
          }}
        >
          <Bell size={17} /> My reminders{' '}
          {reminders.length > 0 && <span aria-live="polite">{reminders.length}</span>}
        </button>
        <button className="new-group" onClick={() => setModal('group')}>
          <Users size={17} /> Create group <Plus size={15} />
        </button>
        {outbox.queue.length > 0 && (
          <div className="outbox-indicator">
            <Clock3 size={15} /> {outbox.queue.length} pending message
            {outbox.queue.length !== 1 ? 's' : ''}
          </div>
        )}
        <footer className="rail-footer">
          <Avatar name={user.name} size="small" online={connected} />
          <div>
            <b>{user.name}</b>
            <small>My account</small>
          </div>
          <button
            className="rail-logout"
            aria-label="Sign out"
            title="Sign out"
            onClick={() => logout().catch((e) => setError(e.message))}
          >
            <LogOut size={18} />
          </button>
        </footer>
      </aside>
      <main className="chat-main">
        {selected ? (
          <>
            <header className="chat-header">
              <button
                className="icon-btn mobile-back"
                onClick={() => setMobileChat(false)}
                aria-label="Back"
              >
                <ArrowLeft />
              </button>
              <Avatar
                name={name}
                group={selected.kind === 'group'}
                online={peer && online.has(peer.id)}
              />
              <div className="chat-heading">
                <h1>{name}</h1>
                <p>
                  {typingNames.length ? (
                    <span className="typing-text">{typingNames.join(', ')} typing…</span>
                  ) : selected.kind === 'group' ? (
                    `${selected.members.length} members · ${selected.members.filter((m) => online.has(m.id)).length} online`
                  ) : online.has(peer?.id) ? (
                    'Online'
                  ) : (
                    'Offline'
                  )}
                </p>
              </div>
              <span className={`connection-status ${connected ? '' : 'disconnected'}`}>
                {connected ? <Wifi size={15} /> : <WifiOff size={15} />}{' '}
                {connected ? 'Live' : 'Offline'}
              </span>
              <button
                className="intel-launch"
                aria-label="Project intelligence"
                title="Project intelligence"
                onClick={() => setIntelTab('overview')}
              >
                <Sparkles size={19} />
                <span>Intelligence</span>
                {reviewCount > 0 && <b>{reviewCount}</b>}
              </button>
              <button
                aria-label="Conversation details"
                title="Conversation details"
                className={'icon-btn info-button ' + (panel ? 'selected' : '')}
                onClick={() => setPanel(!panel)}
              >
                <Info size={21} />
              </button>
            </header>
            {!connected && (
              <div className="offline-banner">
                <WifiOff size={16} /> You're offline. Text messages will send automatically
                when you reconnect.
              </div>
            )}
            {error && (
              <div className="error error-banner" role="alert">
                {error}
                <button onClick={() => setError('')} aria-label="Dismiss error">
                  <X size={16} />
                </button>
              </div>
            )}
            <div className="timeline" ref={scroll}>
              {cursor && (
                <button className="older" onClick={older} disabled={loading}>
                  <RefreshCw size={14} />
                  {loading ? 'Loading…' : 'Load older messages'}
                </button>
              )}
              {!items.length && !queued.length && (
                <div className="empty-conversation">
                  <MessageCircle size={36} />
                  <h3>{loading ? 'Loading messages…' : 'Say hello!'}</h3>
                  <p>
                    {loading ? '' : 'Start with a message, share a file or create an action.'}
                  </p>
                </div>
              )}
              {items.map((m, i) => (
                <React.Fragment key={m.id}>
                  {(i === 0 || dayLabel(m.createdAt) !== dayLabel(items[i - 1].createdAt)) && (
                    <div className="date-divider">
                      <span>{dayLabel(m.createdAt)}</span>
                    </div>
                  )}
                  <Message
                    message={m}
                    self={user.id}
                    group={selected.kind === 'group'}
                    onResolve={resolve}
                    onCapture={capture}
                  />
                </React.Fragment>
              ))}
              {queued.map((m) => (
                <div className="message-row mine" key={m.clientId}>
                  <div className="message-content">
                    <div className="bubble pending">
                      <div className="message-text">{m.text}</div>
                      <div className="message-meta">
                        {m.error ? 'Failed' : connected ? 'Sending…' : 'Queued'}{' '}
                        <Clock3 size={14} />
                      </div>
                      {m.error && (
                        <div className="pending-error">
                          {m.error}
                          <button onClick={() => outbox.retry(m.clientId)}>Retry</button>
                          <button onClick={() => outbox.discard(m.clientId)}>Discard</button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ))}
              {typingNames.length > 0 && (
                <div className="typing-dots" aria-label="Teammate typing">
                  <i />
                  <i />
                  <i />
                </div>
              )}
            </div>
            <div className="composer-wrap">
              {file && (
                <div className="file-selected">
                  <FileText size={17} />
                  {file.value.name}
                  <button
                    className="icon-btn"
                    disabled={uploading}
                    onClick={() => setFile(null)}
                    aria-label="Remove file"
                  >
                    <X size={17} />
                  </button>
                </div>
              )}
              <form className="composer" onSubmit={submit}>
                <div className="composer-top">
                  <button
                    className={'mode-btn ' + (kind === 'action' ? 'on' : '')}
                    type="button"
                    disabled={!!file || uploading}
                    onClick={() => setKind((k) => (k === 'action' ? 'text' : 'action'))}
                  >
                    <Zap size={16} /> {kind === 'action' ? 'Action item' : 'Message as action'}
                  </button>
                  {kind === 'action' && (
                    <small className="muted">Track this until it's resolved.</small>
                  )}
                </div>
                <textarea
                  ref={inputRef}
                  placeholder={
                    kind === 'action' ? 'What needs to be done?' : 'Write a message…'
                  }
                  aria-label="Message"
                  value={draft}
                  maxLength={4000}
                  rows={2}
                  onChange={(e) => changeDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      e.currentTarget.form.requestSubmit();
                    }
                  }}
                />
                <div className="composer-bottom">
                  <button
                    className="icon-btn"
                    title="Attach file"
                    aria-label="Attach file"
                    disabled={uploading || !connected}
                    type="button"
                    onClick={() => fileInput.current.click()}
                  >
                    <Paperclip size={21} />
                  </button>
                  <input
                    ref={fileInput}
                    type="file"
                    hidden
                    accept=".png,.jpg,.jpeg,.gif,.webp,.pdf,.txt,.md,.csv,.docx,.xlsx,.pptx"
                    onChange={(e) => {
                      const f = e.target.files[0];
                      if (f) {
                        if (f.size > 8 * 1024 * 1024)
                          setError('Files must be 8 MB or smaller.');
                        else {
                          setFile({ value: f, clientId: crypto.randomUUID() });
                          setKind('text');
                        }
                      }
                      e.target.value = '';
                    }}
                  />
                  <span className="composer-hint">Shift + Enter for a new line</span>
                  <button
                    className="primary send"
                    type="submit"
                    disabled={uploading || (!draft.trim() && !file)}
                  >
                    {uploading ? 'Uploading…' : 'Send'} <Send size={17} />
                  </button>
                </div>
              </form>
            </div>
          </>
        ) : (
          <div className="welcome-chat">
            <div className="welcome-icon">
              <Radio size={44} />
            </div>
            <h1>Your next conversation starts here.</h1>
            <p>Connect with teammates, exchange files and keep decisions moving.</p>
            <button className="primary" onClick={() => setModal('direct')}>
              <Plus size={19} /> New conversation
            </button>
            {error && <p className="error">{error}</p>}
          </div>
        )}
      </main>
      {selected && panel && (
        <MemberPanel
          key={selected.id}
          conversation={selected}
          user={user}
          online={online}
          actions={actions}
          close={() => setPanel(false)}
          onResolve={resolve}
          refresh={refresh}
          setError={setError}
        />
      )}
      {selected && intelTab && (
        <Intelligence
          key={selected.id + ':' + intelTab}
          conversation={selected}
          user={user}
          signal={intelSignal}
          initialTab={intelTab}
          close={() => setIntelTab(null)}
        />
      )}
      {reminderOpen && (
        <Reminders
          items={reminders}
          error={reminderError}
          refresh={refreshReminders}
          conversationName={(id) => {
            const c = conversations.find((c) => c.id === id);
            return c ? conversationName(c, user.id) : 'Conversation';
          }}
          close={() => setReminderOpen(false)}
          choose={(id) => {
            choose(id);
            setReminderOpen(false);
            setIntelTab('tasks');
          }}
        />
      )}
      {modal && (
        <NewConversation mode={modal} close={() => setModal(null)} created={created} />
      )}
    </div>
  );
}
