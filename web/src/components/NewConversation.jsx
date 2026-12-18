import React, { useEffect, useState } from 'react';
import { ArrowUpRight, Check, ChevronRight, Search, X } from 'lucide-react';
import { api } from '../api.js';
import Avatar from './Avatar.jsx';

export default function NewConversation({ mode, close, created }) {
  const [users, setUsers] = useState([]);
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState([]);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(
      () =>
        api('/users?q=' + encodeURIComponent(query), { signal: controller.signal })
          .then((r) => setUsers(r.users))
          .catch((e) => {
            if (e.name !== 'AbortError') setError(e.message);
          }),
      180,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query]);
  async function make(body) {
    setBusy(true);
    setError('');
    try {
      const result = await api('/conversations/' + mode, { method: 'POST', body });
      created(result.conversation);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <section className="modal" role="dialog" aria-modal="true" aria-label="New conversation">
        <div className="modal-header">
          <div>
            <h2>{mode === 'group' ? 'Create a group' : 'New conversation'}</h2>
            <p>
              {mode === 'group'
                ? 'Give your team a shared space.'
                : 'Choose a teammate to message.'}
            </p>
          </div>
          <button className="icon-btn" onClick={close} aria-label="Close">
            <X />
          </button>
        </div>
        {mode === 'group' && (
          <label className="field">
            Group name
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Product team"
              maxLength={60}
            />
          </label>
        )}
        <div className="searchbox modal-search">
          <Search size={18} />
          <input
            autoFocus
            placeholder="Search people by name"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        {picked.length > 0 && (
          <div className="selected-people">
            {picked.map((p) => (
              <button key={p.id} onClick={() => setPicked((x) => x.filter((y) => y.id !== p.id))}>
                {p.name}
                <X size={12} />
              </button>
            ))}
          </div>
        )}
        <div className="directory">
          {users.length ? (
            users.map((u) => (
              <button
                className="directory-user"
                key={u.id}
                disabled={busy}
                onClick={() =>
                  mode === 'direct'
                    ? make({ userId: u.id })
                    : setPicked((p) =>
                        p.some((x) => x.id === u.id) ? p.filter((x) => x.id !== u.id) : [...p, u],
                      )
                }
              >
                <Avatar name={u.name} />
                <span>{u.name}</span>
                {picked.some((p) => p.id === u.id) ? (
                  <Check size={18} />
                ) : (
                  <ChevronRight size={17} />
                )}
              </button>
            ))
          ) : (
            <p className="muted center">No people found. Ask teammates to register first.</p>
          )}
        </div>
        {error && <p className="error">{error}</p>}
        {mode === 'group' && (
          <button
            className="primary big"
            disabled={busy || name.trim().length < 2 || !picked.length}
            onClick={() => make({ name, memberIds: picked.map((u) => u.id) })}
          >
            Create group <ArrowUpRight size={17} />
          </button>
        )}
      </section>
    </div>
  );
}
