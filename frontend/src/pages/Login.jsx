import React, { useState } from 'react';
import { Layers, ShieldCheck, Activity, Workflow, UserCheck, MapPin } from 'lucide-react';
import { api } from '../api';
import { Field } from '../components/UI';
import { ReceiptLookup } from '../components/CitizenServices';

const DEMO_STAFF_ACCOUNTS = [
  { role: 'Section Officer', dept: 'Revenue', email: 'officer@fileflow.app' },
  { role: 'Clerk / Staff', dept: 'Revenue', email: 'clerk@fileflow.app' },
  { role: 'Monitoring Authority', dept: 'All Depts', email: 'monitor@fileflow.app' },
  { role: 'Administrator', dept: 'Organisation', email: 'admin@fileflow.app' },
  { role: 'Section Officer', dept: 'Finance', email: 'finance.officer@fileflow.app' },
  { role: 'Section Officer', dept: 'Public Works', email: 'pw.officer@fileflow.app' },
  { role: 'Section Officer', dept: 'Urban Planning', email: 'planning.officer@fileflow.app' },
  { role: 'Section Officer', dept: 'Legal & Compliance', email: 'legal.officer@fileflow.app' },
];

export default function Login({ onLogin, notice = '' }) {
  const [portal, setPortal] = useState('citizen');
  const [mode, setMode] = useState('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [selectedCard, setSelectedCard] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(notice);
  const [pin, setPin] = useState('');
  const [locality, setLocality] = useState('');
  const [pinSource, setPinSource] = useState('');
  const [pinBusy, setPinBusy] = useState(false);

  async function lookupPin() {
    if (!/^\d{6}$/.test(pin.trim())) {
      setError('Enter a valid 6-digit Indian PIN code (e.g. 110001 or 201001).');
      return;
    }
    setPinBusy(true);
    setError('');
    try {
      const res = await api(`/integrations/pincode/${pin.trim()}`);
      setLocality(res.locality || '');
      setPinSource(`${res.district}, ${res.state} (${res.source})`);
    } catch (e) {
      setError(e.message);
    } finally {
      setPinBusy(false);
    }
  }

  function switchPortal(key) {
    setPortal(key);
    setMode('login');
    setEmail('');
    setPassword('');
    setSelectedCard('');
    setError('');
    setMessage('');
  }

  function fillDemo(accountEmail) {
    setMode('login');
    setSelectedCard(accountEmail);
    setEmail(accountEmail);
    setPassword('FileFlow@123');
    setError('');
    setMessage('Demo credentials filled. Sign in to continue.');
  }

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      onLogin(await api('/auth/login', { method: 'POST', body: { email, password } }));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function register(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    const data = Object.fromEntries(new FormData(e.currentTarget));
    try {
      await api('/auth/citizen-register', { method: 'POST', body: data });
      setMode('login');
      setEmail(data.email);
      setPassword('');
      setMessage('Account created. Sign in with your new password.');
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login">
      <section className="login-story">
        <span className="story-orb" aria-hidden="true" />
        <div className="brand">
          <span className="brand-icon"><Layers /></span>
          FileFlow
          <span className="brand-tag">GOVERNMENT INTELLIGENCE</span>
        </div>
        <div className="story-content">
          <span className="eyebrow">CONNECTED PUBLIC SERVICES</span>
          <h1>Your request.<br />A clear next step.</h1>
          <p>Submit an application. Raise a complaint.<br />Stay informed as your file moves forward.</p>
          <div className="story-grid">
            <div><Activity /><b>Follow your progress</b><span>See updates from your department.</span></div>
            <div><Workflow /><b>Help is available</b><span>A clerk can register on your behalf.</span></div>
          </div>
          <div className="sample-card">
            <div><span className="pulse" /> ONLINE AND AT THE SERVICE DESK</div>
            <p>Submit · Review · Update · Resolve</p>
            <small>No online account? Ask a clerk for assistance and keep your tracking receipt.</small>
          </div>
        </div>
        <footer>FILEFLOW <span>GOVERNMENT WORKFLOW INTELLIGENCE</span></footer>
      </section>

      <section className="login-form">
        <div className="login-box">
          <div className="portal-switch">
            <button type="button" className={portal === 'citizen' ? 'selected' : ''} aria-pressed={portal === 'citizen'} onClick={() => switchPortal('citizen')}>
              Citizen portal
            </button>
            <button type="button" className={portal === 'staff' ? 'selected' : ''} aria-pressed={portal === 'staff'} onClick={() => switchPortal('staff')}>
              Staff workspace
            </button>
          </div>

          <div className="login-mode-panel" key={`${portal}-${mode}`}>
            <span className="pill">
              <ShieldCheck size={15} />
              {portal === 'citizen' ? 'Your personal service portal' : 'Authorised staff access'}
            </span>

            <h2>
              {mode === 'register'
                ? 'Create citizen account'
                : mode === 'track'
                ? 'Track your receipt'
                : portal === 'citizen'
                ? 'Citizen sign in'
                : 'Staff sign in'}
            </h2>
            <p>
              {mode === 'track'
                ? 'Use the tracking number and private code provided by the clerk.'
                : portal === 'citizen'
                ? 'Applications, complaints and status updates in one place.'
                : 'Choose a demo workspace or enter your assigned credentials.'}
            </p>

            {mode === 'login' && portal === 'staff' && (
              <div className="demo-section demo-workspace">
                <label className="demo-select">
                  <span>Demo workspace</span>
                  <select
                    aria-label="Choose a demo workspace"
                    value={selectedCard}
                    onChange={e => {
                      if (e.target.value) {
                        fillDemo(e.target.value);
                      } else {
                        setSelectedCard('');
                        setEmail('');
                        setPassword('');
                        setMessage('');
                      }
                    }}
                  >
                    <option value="">Choose a role to fill demo credentials</option>
                  {DEMO_STAFF_ACCOUNTS.map(acc => (
                      <option key={acc.email} value={acc.email}>{acc.role} · {acc.dept}</option>
                  ))}
                  </select>
                </label>
                <small className="demo-hint">Shared demo password: <code>FileFlow@123</code></small>
              </div>
            )}

            {mode === 'login' && portal === 'citizen' && (
              <div className="demo-section">
                <button
                  type="button"
                  className={'role full-role' + (selectedCard === 'citizen@fileflow.app' ? ' selected' : '')}
                  aria-pressed={selectedCard === 'citizen@fileflow.app'}
                  onClick={() => fillDemo('citizen@fileflow.app')}
                >
                  <UserCheck size={16} />
                  <div>
                    <b>Demo Citizen: Asha Patel</b>
                    <small>citizen@fileflow.app · 5 seeded requests</small>
                  </div>
                </button>
              </div>
            )}

            {mode === 'track' ? (
              <ReceiptLookup />
            ) : mode === 'register' ? (
              <form onSubmit={register}>
                <Field label="Full name">
                  <input name="name" minLength={2} maxLength={100} required autoComplete="name" placeholder="Enter your full name" />
                </Field>
                <Field label="Email address">
                  <input name="email" type="email" required autoComplete="email" placeholder="you@example.com" />
                </Field>
                <Field label="Choose password">
                  <input name="password" type="password" minLength={8} maxLength={100} required autoComplete="new-password" placeholder="Minimum 8 characters" />
                </Field>
                <Field label="Phone (optional)">
                  <input name="phone" type="tel" maxLength={25} placeholder="Contact number" />
                </Field>
                <Field label="PIN code auto-fill (optional — India Post API)">
                  <div className="qa-form">
                    <input
                      value={pin}
                      onChange={e => setPin(e.target.value)}
                      placeholder="6-digit PIN (e.g. 110001)"
                      maxLength={6}
                    />
                    <button type="button" onClick={lookupPin} disabled={pinBusy}>
                      <MapPin size={14} /> {pinBusy ? 'Checking…' : 'Lookup PIN'}
                    </button>
                  </div>
                  {pinSource && <span className="hint-text">{pinSource}</span>}
                </Field>
                <Field label="Locality / Ward (optional)">
                  <input
                    name="locality"
                    value={locality}
                    onChange={e => setLocality(e.target.value)}
                    maxLength={160}
                    placeholder="e.g. Central Ward"
                  />
                </Field>
                <button className="primary full" disabled={busy}>{busy ? 'Creating account…' : 'Create account'}</button>
              </form>
            ) : (
              <form onSubmit={submit}>
                <Field label="Email address">
                  <input
                    type="email"
                    value={email}
                    onChange={e => { setEmail(e.target.value); setSelectedCard(''); }}
                    required
                    autoComplete="username"
                    placeholder={portal === 'citizen' ? 'you@example.com' : 'name@fileflow.app'}
                  />
                </Field>
                <Field label="Password">
                  <input
                    type="password"
                    value={password}
                    onChange={e => { setPassword(e.target.value); setSelectedCard(''); }}
                    required
                    autoComplete="current-password"
                    placeholder="Enter your password"
                  />
                </Field>
                <button className="primary full" disabled={busy}>
                  {busy ? 'Signing in…' : portal === 'citizen' ? 'Sign in to citizen portal' : 'Sign in to workspace'}
                </button>
              </form>
            )}
          </div>

          {error && <div role="alert" className="error">{error}</div>}
          {message && <div role="status" className="success">{message}</div>}

          {portal === 'citizen' && (
            <div className="login-links">
              {mode !== 'login' && <button type="button" onClick={() => { setMode('login'); setError(''); }}>Back to sign in</button>}
              {mode !== 'register' && <button type="button" onClick={() => { setMode('register'); setError(''); setMessage(''); }}>Create citizen account</button>}
              {mode !== 'track' && <button type="button" onClick={() => { setMode('track'); setError(''); setMessage(''); }}>Track a receipt</button>}
            </div>
          )}

          <div className="access-note">
            <b>{portal === 'citizen' ? 'Service desk assistance' : 'Role-based workspace'}</b>
            <p>
              {portal === 'citizen'
                ? 'Sign in with your citizen account, create a new account, or track a clerk receipt above. Clerk assistance remains available for walk-in applicants.'
                : 'Actual workspace access is determined by the server-authenticated account.'}
            </p>
          </div>
        </div>
        <small>Administrative decisions remain with authorised officials.</small>
      </section>
    </div>
  );
}
