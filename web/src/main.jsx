import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowRight, Radio, MessageSquare, ShieldCheck, Layers3, Zap } from 'lucide-react';
import { api } from './api.js';
import Workspace from './Workspace.jsx';
import './styles.css';

function Auth({ onLogin }) {
  const [register, setRegister] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const body = Object.fromEntries(new FormData(event.currentTarget));
    try {
      const result = await api('/auth/' + (register ? 'register' : 'login'), {
        method: 'POST',
        body,
      });
      onLogin(result.user);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="auth-page">
      <section className="auth-story">
        <div className="brand">
          <div className="brand-logo">
            <Radio size={25} />
          </div>{' '}
          RelayDesk<span>.</span>
        </div>
        <div className="auth-story-copy">
          <p className="eyebrow">
            <span className="live-dot" /> YOUR TEAM, IN SYNC
          </p>
          <h1>
            Make work
            <br />
            move forward.
          </h1>
          <p>
            One place for real-time conversations, shared files and decisions that don't get lost in
            the scroll.
          </p>
          <div className="auth-features">
            <div>
              <MessageSquare size={20} />
              <span>Instant team conversations</span>
            </div>
            <div>
              <ShieldCheck size={20} />
              <span>Role-based group access</span>
            </div>
            <div>
              <Zap size={20} />
              <span>Offline queue &amp; safe retries</span>
            </div>
          </div>
        </div>
        <div className="auth-bottom">
          <Layers3 size={18} /> Built for the way teams work.
        </div>
      </section>
      <section className="auth-form-wrap">
        <div className="auth-form">
          <div className="auth-mobile-brand">
            <Radio /> RelayDesk.
          </div>
          <p className="eyebrow">WORKSPACE ACCESS</p>
          <h2>{register ? 'Create your account' : 'Welcome back.'}</h2>
          <p>
            {register
              ? 'Join your teammates and start a conversation.'
              : 'Sign in to pick up where you left off.'}
          </p>
          <form onSubmit={submit}>
            {register && (
              <label>
                Full name
                <input
                  name="name"
                  autoComplete="name"
                  required
                  minLength={2}
                  maxLength={60}
                  placeholder="Alex Morgan"
                />
              </label>
            )}
            <label>
              Email address
              <input
                name="email"
                type="email"
                autoComplete="email"
                required
                placeholder="alex@example.com"
              />
            </label>
            <label>
              Password
              <input
                name="password"
                type="password"
                autoComplete={register ? 'new-password' : 'current-password'}
                required
                minLength={8}
                placeholder="At least 8 characters"
              />
            </label>
            {error && (
              <div className="error" role="alert">
                {error}
              </div>
            )}
            <button type="submit" className="primary big" disabled={busy}>
              {busy ? 'Please wait…' : register ? 'Create account' : 'Sign in'}{' '}
              <ArrowRight size={18} />
            </button>
          </form>
          <div className="auth-switch">
            {register ? 'Already a member?' : 'New to RelayDesk?'}{' '}
            <button
              onClick={() => {
                setRegister(!register);
                setError('');
              }}
            >
              {register ? 'Sign in' : 'Create an account'}
            </button>
          </div>
        </div>
      </section>
    </main>
  );
}

function App() {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    api('/auth/me')
      .then((x) => setUser(x.user))
      .catch(() => {})
      .finally(() => setLoading(false));
    const onExpired = () => setUser(null);
    window.addEventListener('relay:expired', onExpired);
    return () => window.removeEventListener('relay:expired', onExpired);
  }, []);
  async function logout() {
    await api('/auth/logout', { method: 'POST' });
    setUser(null);
  }
  if (loading)
    return (
      <div className="loading-screen">
        <Radio size={30} /> Connecting to RelayDesk…
      </div>
    );
  return user ? (
    <Workspace key={user.id} user={user} logout={logout} />
  ) : (
    <Auth onLogin={setUser} />
  );
}
createRoot(document.getElementById('root')).render(<App />);
