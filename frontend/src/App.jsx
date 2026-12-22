import React, { useEffect, useState } from 'react';
import {
  Layers, LayoutDashboard, ListTodo, Files, PlusCircle, ChartNoAxesCombined,
  Download, Users, Settings, History, Bell, LogOut, RefreshCw, ShieldCheck, Sparkles
} from 'lucide-react';
import { api, labels } from './api';
import Login from './pages/Login';
import Officer from './pages/Officer';
import Clerk from './pages/Clerk';
import Monitor from './pages/Monitor';
import Admin from './pages/Admin';
import Citizen from './pages/Citizen';
import FileDetail from './components/FileDetail';
import { Badge, Empty } from './components/UI';

const navs = {
  citizen: [['submissions', 'My submissions', Files], ['submit', 'New submission', PlusCircle], ['profile', 'My profile', Users], ['claim', 'Link a receipt', History]],
  officer: [['overview', 'Overview', LayoutDashboard], ['queue', 'Action queue', ListTodo], ['alerts', 'Live alerts', Bell]],
  clerk: [['register', 'File register', Files], ['assisted', 'Citizen assistance', Users], ['intake', 'Register a file', PlusCircle], ['alerts', 'Live alerts', Bell]],
  monitor: [['analytics', 'Department analytics', ChartNoAxesCombined], ['reports', 'Compliance reports', Download], ['alerts', 'Live alerts', Bell]],
  admin: [['users', 'User management', Users], ['rules', 'SLA configuration', Settings], ['ai', 'AI provider', Sparkles], ['audit', 'Audit trail', History]],
};

const titles = {
  submissions: ['Your requests, all in one place', 'Track your applications and complaints from submission to resolution.'],
  submit: ['How can we help?', 'Send an application or complaint to the right department.'],
  profile: ['Your citizen profile', 'Keep your name and contact details up to date.'],
  claim: ['Bring your receipt online', 'Link a submission registered for you by a clerk.'],
  assisted: ['A helping hand at the service desk', 'Register applications and complaints for people who need assistance.'],
  overview: ['Your department, in focus', 'Understand bottlenecks. Prioritise the files that need you.'],
  queue: ['Turn insight into action', 'Review recommendations and record your next administrative step.'],
  register: ['Keep every file moving', 'A reliable record of your department’s workflow.'],
  intake: ['Start with a complete record', 'Register a new department file and start its tracking trail.'],
  analytics: ['The bigger picture', 'Monitor department backlogs, escalations and recurring delays.'],
  reports: ['Clear evidence. Better oversight.', 'Review and export the current compliance snapshot.'],
  alerts: ['Stay ahead of the delay', 'Active alerts clear automatically when file movement resumes.'],
  users: ['The right access for every role', 'Manage people, permissions and department access.'],
  rules: ['Set the standard for progress', 'Configure stage timelines for each department.'],
  ai: ['Hybrid AI integration', 'Configure Gemini, OpenAI-compatible, Ollama, or built-in ML intelligence.'],
  audit: ['Every decision, accounted for', 'Trace changes to files, rules and user accounts.'],
};

export default function App() {
  const [user, setUser] = useState(null);
  const [checking, setChecking] = useState(true);
  const [view, setView] = useState('');
  const [files, setFiles] = useState([]);
  const [alerts, setAlerts] = useState([]);
  const [config, setConfig] = useState({ stages: [], departments: [] });
  const [error, setError] = useState('');
  const [sessionNotice, setSessionNotice] = useState('');
  const [selected, setSelected] = useState(null);
  const [live, setLive] = useState(false);
  const [loading, setLoading] = useState(false);

  function login(u) {
    setUser(u);
    setView(navs[u.role][0][0]);
    setError('');
    setSessionNotice('');
  }

  useEffect(() => {
    api('/auth/me').then(login).catch(() => {}).finally(() => setChecking(false));
  }, []);

  useEffect(() => {
    const onExpired = () => {
      setUser(null);
      setFiles([]);
      setAlerts([]);
      setSelected(null);
      setSessionNotice('Your session has expired. Please sign in again.');
    };
    window.addEventListener('fileflow:unauthorized', onExpired);
    return () => window.removeEventListener('fileflow:unauthorized', onExpired);
  }, []);

  async function load() {
    if (!user) return;
    setLoading(true);
    try {
      const needFiles = user.role !== 'admin';
      const [f, a, c] = await Promise.all([
        user.role === 'citizen' ? api('/citizen/submissions') : needFiles ? api('/files') : Promise.resolve([]),
        user.role === 'citizen' || !needFiles ? Promise.resolve([]) : api('/alerts'),
        api('/config'),
      ]);
      setFiles(f);
      setAlerts(a);
      setConfig(c);
      setError('');
    } catch (e) {
      if (e.status !== 401) setError(e.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!user) return;
    load();
    let ws, timer, ping, stopped = false;
    function connect() {
      ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws/alerts`);
      ws.onopen = () => {
        setLive(true);
        ping = setInterval(() => {
          if (ws.readyState === 1) ws.send('ping');
        }, 20000);
      };
      ws.onmessage = e => {
        if (JSON.parse(e.data).type === 'refresh') load();
      };
      ws.onclose = () => {
        setLive(false);
        clearInterval(ping);
        if (!stopped) timer = setTimeout(connect, 5000);
      };
    }
    connect();
    const poll = setInterval(load, 60000);
    return () => {
      stopped = true;
      clearTimeout(timer);
      clearInterval(ping);
      clearInterval(poll);
      ws?.close();
    };
  }, [user]);

  async function logout() {
    try {
      await api('/auth/logout', { method: 'POST' });
      setUser(null);
      setFiles([]);
      setAlerts([]);
      setSelected(null);
      setSessionNotice('');
    } catch (e) {
      setError(e.message);
    }
  }

  if (checking) {
    return (
      <div className="loading-screen">
        <div className="loading-badge">
          <span className="brand-icon loading-emblem"><Layers size={22} /></span>
          <span>Loading your workspace…</span>
        </div>
      </div>
    );
  }
  if (!user) return <Login onLogin={login} notice={sessionNotice} />;

  const deptName = config.departments.find(d => d.id === user.department_id)?.name;
  const eyebrow =
    user.role === 'citizen'
      ? 'CITIZEN SERVICES'
      : user.role === 'monitor'
      ? 'ORGANISATION OVERVIEW'
      : user.role === 'admin'
      ? 'ORGANISATION ADMINISTRATION'
      : deptName
      ? `${deptName.toUpperCase()} DEPARTMENT`
      : 'DEPARTMENT WORKSPACE';

  const shared = {
    files,
    user,
    config,
    onSelect: setSelected,
    onChange: load,
    view,
    onNavigate: setView,
    onProfile: p => setUser(u => ({ ...u, name: p.name })),
  };

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-icon"><Layers /></span>
          FileFlow
        </div>
        <span className="workspace-label">{labels[user.role]} WORKSPACE</span>
        <nav aria-label="Workspace navigation">
          {navs[user.role].map(([key, label, Icon]) => (
            <button className={view === key ? 'active' : ''} key={key} onClick={() => setView(key)} aria-current={view === key ? 'page' : undefined}>
              <Icon size={19} />
              {label}
              {key === 'alerts' && <span className={`nav-count${alerts.length > 0 ? ' has-alerts' : ''}`}>{alerts.length}</span>}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-card">
            <ShieldCheck size={20} />
            <b>Human decisions.<br />Intelligent support.</b>
            <p>Decision-support portal<br />Audit-ready workflow</p>
          </div>
          <div className="user-profile">
            <span className="avatar">{user.name.split(' ').slice(0, 2).map(n => n[0]).join('')}</span>
            <div>
              <b>{user.name}</b>
              <small>{labels[user.role]}</small>
            </div>
            <button aria-label="Sign out" onClick={logout}><LogOut size={18} /></button>
          </div>
        </div>
      </aside>

      <div className="main-shell">
        <main>
          <div className="page-transition" key={view}>
            <header className="workspace-header">
              <div className="workspace-meta">
                <span className="eyebrow">{eyebrow}</span>
                <div className="workspace-status">
                  <span className={'connection ' + (live ? 'online' : '')}>
                    {live ? 'Live updates connected' : 'Reconnecting · refresh available'}
                  </span>
                  <span className="date">{new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</span>
                </div>
              </div>
              <div className="page-heading">
                <div>
                  <h1>{titles[view]?.[0]}</h1>
                  <p>{titles[view]?.[1]}</p>
                </div>
                <button onClick={load} disabled={loading}>
                  <RefreshCw size={16} className={loading ? 'spin' : ''} /> Refresh
                </button>
              </div>
            </header>

            {error && <div className="error" role="alert">{error}</div>}

            {view === 'alerts' ? (
              <section className="panel">
                <div className="panel-heading">
                  <div>
                    <h3>Active stagnation alerts</h3>
                    <p>Alerts are scoped to your access. Refresh runs automatically.</p>
                  </div>
                  <span className="count">{alerts.length} active</span>
                </div>
                {alerts.length ? (
                  alerts.map((a, idx) => (
                    <button className="alert-row" style={{ '--row-i': idx }} key={a.id} onClick={() => setSelected(a.file_id)}>
                      <Bell size={20} />
                      <div>
                        <b>{a.file_id}</b>
                        <p>{files.find(f => f.id === a.file_id)?.title}</p>
                      </div>
                      <Badge value={a.severity} />
                      <small>{new Date(a.created_at).toLocaleString()}</small>
                    </button>
                  ))
                ) : (
                  <Empty>No active alerts. All files are within current thresholds.</Empty>
                )}
              </section>
            ) : user.role === 'citizen' ? (
              <Citizen {...shared} />
            ) : user.role === 'officer' ? (
              <Officer {...shared} />
            ) : user.role === 'clerk' ? (
              <Clerk {...shared} />
            ) : user.role === 'monitor' ? (
              <Monitor {...shared} />
            ) : (
              <Admin {...shared} />
            )}
          </div>

          <footer className="main-footer">
            FileFlow <span>Probable causes are recommendations. Officials retain final authority.</span>
          </footer>
        </main>
      </div>

      {selected && (
        <FileDetail
          id={selected}
          user={user}
          config={config}
          onClose={() => setSelected(null)}
          onChange={load}
        />
      )}
    </div>
  );
}
