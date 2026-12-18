import React, { useEffect, useState } from 'react';
import { Check, CircleCheck, Ellipsis, Plus, Search, Users, X, Zap } from 'lucide-react';
import { api, convoPath } from '../api.js';
import { conversationName, dayLabel } from '../model.js';
import Avatar from './Avatar.jsx';

export default function MemberPanel({
  conversation,
  user,
  online,
  actions,
  close,
  onResolve,
  refresh,
  setError,
}) {
  const [add, setAdd] = useState(false);
  const [directory, setDirectory] = useState([]);
  const [query, setQuery] = useState('');
  const [rename, setRename] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [busy, setBusy] = useState(false);
  const admin =
    conversation.kind === 'group' &&
    conversation.members.some((m) => m.id === user.id && m.role === 'admin');
  useEffect(() => {
    if (!add) return;
    const controller = new AbortController();
    const timer = setTimeout(
      () =>
        api('/users?q=' + encodeURIComponent(query), { signal: controller.signal })
          .then((r) => setDirectory(r.users))
          .catch((e) => {
            if (e.name !== 'AbortError') setError(e.message);
          }),
      180,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [add, query, setError]);
  async function change(path, method, body) {
    setBusy(true);
    try {
      await api(convoPath(conversation.id) + path, { method, body });
      await refresh();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <aside className="detail-panel">
      <header className="detail-header">
        <h3>Conversation details</h3>
        <button className="icon-btn" onClick={close} aria-label="Hide details">
          <X size={20} />
        </button>
      </header>
      <div className="detail-profile">
        <Avatar
          name={conversationName(conversation, user.id)}
          group={conversation.kind === 'group'}
          size="large"
        />
        <h3>{conversationName(conversation, user.id)}</h3>
        <p>
          {conversation.kind === 'group'
            ? `${conversation.members.length} members`
            : 'Direct conversation'}
        </p>
        {admin && !renaming && (
          <button
            className="subtle"
            onClick={() => {
              setRename(conversation.name);
              setRenaming(true);
            }}
          >
            Rename group
          </button>
        )}
        {renaming && (
          <form
            className="inline-form"
            onSubmit={async (e) => {
              e.preventDefault();
              await change('', 'PATCH', { name: rename });
              setRenaming(false);
            }}
          >
            <input
              value={rename}
              onChange={(e) => setRename(e.target.value)}
              minLength={2}
              maxLength={60}
              required
            />
            <button className="subtle" disabled={busy}>
              Save
            </button>
          </form>
        )}
      </div>
      <section className="panel-section">
        <div className="section-title">
          <h4>
            <Users size={16} /> Members
          </h4>
          {admin && (
            <button
              className="icon-btn"
              title="Add member"
              aria-label="Add member"
              onClick={() => setAdd(!add)}
            >
              <Plus size={19} />
            </button>
          )}
        </div>
        {add && (
          <div className="add-members">
            <div className="searchbox">
              <Search size={15} />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Find teammate"
              />
            </div>
            {directory
              .filter((u) => !conversation.members.some((m) => m.id === u.id))
              .map((u) => (
                <button
                  key={u.id}
                  className="directory-user"
                  disabled={busy}
                  onClick={() => change('/members', 'PUT', { userId: u.id, role: 'member' })}
                >
                  {u.name}
                  <Plus size={15} />
                </button>
              ))}
          </div>
        )}
        {conversation.members.map((m) => (
          <div className="member" key={m.id}>
            <Avatar size="tiny" name={m.name} online={online.has(m.id)} />
            <div className="member-name">
              <b>
                {m.name}
                {m.id === user.id ? ' (you)' : ''}
              </b>
              <small>{m.role === 'admin' ? 'Admin' : online.has(m.id) ? 'Online' : 'Member'}</small>
            </div>
            {admin && m.id !== user.id && (
              <details className="member-menu">
                <summary title="Manage member">
                  <Ellipsis size={19} />
                </summary>
                <div>
                  <button
                    disabled={busy}
                    onClick={() =>
                      change('/members', 'PUT', {
                        userId: m.id,
                        role: m.role === 'admin' ? 'member' : 'admin',
                      })
                    }
                  >
                    {m.role === 'admin' ? 'Make member' : 'Make admin'}
                  </button>
                  <button
                    className="danger"
                    disabled={busy}
                    onClick={() => {
                      if (confirm(`Remove ${m.name} from this group?`))
                        change('/members/' + m.id, 'DELETE');
                    }}
                  >
                    Remove
                  </button>
                </div>
              </details>
            )}
          </div>
        ))}
      </section>
      <section className="panel-section actions-section">
        <div className="section-title">
          <h4>
            <Zap size={16} /> Open action items
          </h4>
          <span className="number-pill">{actions.length}</span>
        </div>
        {actions.length ? (
          actions.map((m) => (
            <div className="panel-action" key={m.id}>
              <p>{m.text}</p>
              <small>
                {m.senderName} · {dayLabel(m.createdAt)}
              </small>
              <button onClick={() => onResolve(m)} className="subtle">
                <Check size={15} /> Resolve
              </button>
            </div>
          ))
        ) : (
          <div className="panel-empty">
            <CircleCheck size={28} />
            <b>You're all caught up</b>
            <p>Action items shared in this conversation will appear here.</p>
          </div>
        )}
      </section>
    </aside>
  );
}
