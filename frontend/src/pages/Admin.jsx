import React, { useEffect, useState } from 'react';
import { Users, Settings, History } from 'lucide-react';
import { api, labels } from '../api';
import { Field, Badge, Stat, ConfirmBar } from '../components/UI';

function Rule({ rule, department, save }) {
  const [max, setMax] = useState(Number(rule.max_hours.toFixed(2)));
  const [warning, setWarning] = useState(Number(rule.warning_hours.toFixed(2)));
  return (
    <tr>
      <td>{department}</td>
      <td>{rule.stage}</td>
      <td>
        <input
          aria-label={`${department} ${rule.stage} maximum hours`}
          type="number"
          min="1"
          max="8760"
          value={max}
          onChange={e => setMax(e.target.value)}
        />
      </td>
      <td>
        <input
          aria-label={`${department} ${rule.stage} warning hours`}
          type="number"
          min="1"
          value={warning}
          onChange={e => setWarning(e.target.value)}
        />
      </td>
      <td>
        <button onClick={() => save(rule.id, { max_hours: Number(max), warning_hours: Number(warning) })}>
          Save rule
        </button>
      </td>
    </tr>
  );
}

function formatDetail(detail) {
  if (!detail) return '—';
  try {
    const obj = JSON.parse(detail);
    if (obj && typeof obj === 'object') {
      return Object.entries(obj)
        .map(([k, v]) => `${k}: ${v}`)
        .join(' · ');
    }
  } catch {
    // Plain text detail
  }
  return detail;
}

export default function Admin({ config, view, onChange, user }) {
  const [users, setUsers] = useState([]);
  const [slas, setSlas] = useState([]);
  const [logs, setLogs] = useState([]);
  const [aiCfg, setAiCfg] = useState(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  // Controlled Create Account state so Department hides when Role === 'citizen'
  const [newRole, setNewRole] = useState('officer');
  const [pendingToggle, setPendingToggle] = useState(null);
  const [editingUser, setEditingUser] = useState(null); // { id, name, role, department_id }
  const [clearGemini, setClearGemini] = useState(false);
  const [clearOpenai, setClearOpenai] = useState(false);

  async function load() {
    try {
      const [u, s, l, ai] = await Promise.all([
        api('/admin/users'),
        api('/admin/slas'),
        api('/audit'),
        api('/admin/ai-config'),
      ]);
      setUsers(u);
      setSlas(s);
      setLogs(l);
      setAiCfg(ai);
    } catch (e) {
      setError(e.message);
    }
  }

  useEffect(() => {
    load();
    setPendingToggle(null);
    setEditingUser(null);
  }, [view]);

  async function mutate(path, method, body, successText = 'Changes saved and recorded in the audit trail.') {
    setError('');
    setMessage('');
    try {
      await api(path, { method, body });
      setMessage(successText);
      await load();
      await onChange();
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    }
  }

  async function add(e) {
    e.preventDefault();
    const form = e.currentTarget;
    const d = Object.fromEntries(new FormData(form));
    const payload = {
      ...d,
      role: newRole,
      department_id: newRole === 'citizen' ? null : Number(d.department_id),
    };
    if (await mutate('/admin/users', 'POST', payload, `Account created for ${d.email}.`)) {
      form.reset();
      setNewRole('officer');
    }
  }

  async function saveRoleEdit(e) {
    e.preventDefault();
    if (!editingUser) return;
    const ok = await mutate(
      `/admin/users/${editingUser.id}`,
      'PUT',
      {
        role: editingUser.role,
        department_id: editingUser.role === 'citizen' ? null : Number(editingUser.department_id || 1),
      },
      `Updated role/department for ${editingUser.name}.`
    );
    if (ok) setEditingUser(null);
  }

  async function saveAi(e) {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.currentTarget));
    const payload = {
      ...d,
      clear_gemini_api_key: clearGemini,
      clear_openai_api_key: clearOpenai,
    };
    const ok = await mutate('/admin/ai-config', 'PUT', payload, 'AI provider settings saved and persisted.');
    if (ok) {
      setClearGemini(false);
      setClearOpenai(false);
      e.currentTarget.querySelectorAll('input[type=password]').forEach(i => { i.value = ''; });
    }
  }

  const feedbackBanner = (
    <>
      {error && <div className="error" role="alert">{error}</div>}
      {message && <div className="success" role="status">{message}</div>}
    </>
  );

  return (
    <>
      <div className="stats three">
        <Stat label="User accounts" value={users.length} description="Five permission levels" icon={Users} tone="teal" />
        <Stat label="SLA rules" value={slas.length} description="Department and stage specific" icon={Settings} tone="info" />
        <Stat label="Audit records" value={logs.length} description="Latest 200 recorded changes" icon={History} tone="indigo" />
      </div>

      {/* Fixed toast feedback so bottom-of-page actions (SLA rules, Create user) are always immediately visible */}
      {(error || message) && (
        <div className="toast-banner">
          {error && <div className="error" role="alert" style={{ margin: 0 }}>{error}</div>}
          {message && <div className="success" role="status" style={{ margin: 0 }}>{message}</div>}
        </div>
      )}

      {view === 'ai' ? (
        <section className="panel intake">
          <div className="panel-heading">
            <div>
              <h3>Hybrid AI Provider Settings</h3>
              <p>
                Active backend: <b>{aiCfg?.active_backend?.toUpperCase() || 'BUILT-IN'}</b> ({aiCfg?.active_model || 'Built-in ML'})
              </p>
            </div>
            <Badge value={aiCfg?.active_backend === 'local' ? 'On track' : 'Active'} />
          </div>
          {aiCfg && (
            <form className="form-grid" onSubmit={saveAi}>
              <Field label="Provider mode">
                <select name="provider" defaultValue={aiCfg.configured_provider}>
                  <option value="auto">Auto (use configured LLM key, else Built-in ML)</option>
                  <option value="local">Built-in ML + Document Parser only</option>
                  <option value="gemini">Google Gemini</option>
                  <option value="openai">OpenAI / Compatible API</option>
                  <option value="ollama">Local Ollama</option>
                </select>
              </Field>
              <Field label="Gemini model">
                <input name="gemini_model" defaultValue={aiCfg.gemini_model} />
              </Field>
              <div>
                <Field label={`Gemini API key (${aiCfg.has_gemini_key ? 'Configured' : 'Not set'})`}>
                  <input name="gemini_api_key" type="password" placeholder="Leave blank to keep existing key" autoComplete="off" disabled={clearGemini} />
                </Field>
                {aiCfg.has_gemini_key && (
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, marginBottom: 12, color: '#a83e4c' }}>
                    <input type="checkbox" style={{ width: 'auto' }} checked={clearGemini} onChange={e => setClearGemini(e.target.checked)} />
                    Clear stored Gemini key
                  </label>
                )}
              </div>
              <Field label="OpenAI model">
                <input name="openai_model" defaultValue={aiCfg.openai_model} />
              </Field>
              <div>
                <Field label={`OpenAI API key (${aiCfg.has_openai_key ? 'Configured' : 'Not set'})`}>
                  <input name="openai_api_key" type="password" placeholder="Leave blank to keep existing key" autoComplete="off" disabled={clearOpenai} />
                </Field>
                {aiCfg.has_openai_key && (
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, marginBottom: 12, color: '#a83e4c' }}>
                    <input type="checkbox" style={{ width: 'auto' }} checked={clearOpenai} onChange={e => setClearOpenai(e.target.checked)} />
                    Clear stored OpenAI key
                  </label>
                )}
              </div>
              <Field label="OpenAI base URL">
                <input name="openai_base_url" defaultValue={aiCfg.openai_base_url} />
              </Field>
              <Field label="Ollama base URL">
                <input name="ollama_base_url" defaultValue={aiCfg.ollama_base_url} placeholder="http://127.0.0.1:11434" />
              </Field>
              <Field label="Ollama model">
                <input name="ollama_model" defaultValue={aiCfg.ollama_model} />
              </Field>
              <div className="span-two button-row">
                <button className="primary">Save AI configuration</button>
              </div>
              <p className="muted span-two">
                Configuration is persisted in the local database; API keys are never returned to browsers or stored in audit logs.
              </p>
            </form>
          )}
          {feedbackBanner}
        </section>
      ) : view === 'rules' ? (
        <section className="panel">
          <div className="panel-heading">
            <div>
              <h3>Stage SLA configuration</h3>
              <p>Changes immediately reanalyse affected files. Warning hours must be below the maximum.</p>
            </div>
          </div>
          <div style={{ padding: '0 24px' }}>{feedbackBanner}</div>
          <div className="table-wrap">
            <table className="rules">
              <thead>
                <tr>
                  <th>DEPARTMENT</th>
                  <th>STAGE</th>
                  <th>MAX HOURS</th>
                  <th>WARNING HOURS</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {slas.map(s => (
                  <Rule
                    key={s.id}
                    rule={s}
                    department={config.departments.find(d => d.id === s.department_id)?.name}
                    save={(id, data) => mutate('/admin/slas/' + id, 'PUT', data, 'SLA rule updated and files reanalysed.')}
                  />
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : view === 'audit' ? (
        <section className="panel">
          <div className="panel-heading">
            <h3>System audit trail</h3>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>TIME</th>
                  <th>ACTOR</th>
                  <th>EVENT</th>
                  <th>ENTITY</th>
                  <th>DETAIL</th>
                </tr>
              </thead>
              <tbody>
                {logs.map(l => (
                  <tr key={l.id}>
                    <td>{new Date(l.timestamp).toLocaleString()}</td>
                    <td>
                      <b>{l.actor_name || `User #${l.user_id}`}</b>
                      {l.actor_role && <span className="cell-sub">{labels[l.actor_role] || l.actor_role}</span>}
                    </td>
                    <td>{l.action_type}</td>
                    <td>{l.entity_ref}</td>
                    <td>{formatDetail(l.detail)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!logs.length && <p className="empty">Changes will appear here as users work.</p>}
          </div>
        </section>
      ) : (
        <>
          <section className="panel">
            <div className="panel-heading">
              <div>
                <h3>Access management</h3>
                <p>Department-scoped staff access and organisation-wide oversight.</p>
              </div>
            </div>

            {pendingToggle && (
              <div style={{ padding: '0 24px' }}>
                <ConfirmBar
                  danger={pendingToggle.active}
                  title={pendingToggle.active ? `Deactivate ${pendingToggle.name}?` : `Reactivate ${pendingToggle.name}?`}
                  detail={
                    pendingToggle.active
                      ? `${pendingToggle.email} will immediately lose workspace access and active sessions will be blocked.`
                      : `${pendingToggle.email} will regain access to their assigned workspace.`
                  }
                  confirmLabel={pendingToggle.active ? 'Confirm deactivation' : 'Confirm activation'}
                  onConfirm={async () => {
                    await mutate('/admin/users/' + pendingToggle.id, 'PATCH');
                    setPendingToggle(null);
                  }}
                  onCancel={() => setPendingToggle(null)}
                />
              </div>
            )}

            {editingUser && (
              <div style={{ padding: '0 24px 16px' }}>
                <form className="preview-panel form-grid" onSubmit={saveRoleEdit}>
                  <b className="span-two" style={{ marginBottom: 10 }}>Edit access for {editingUser.name}</b>
                  <Field label="Role">
                    <select
                      value={editingUser.role}
                      onChange={e => setEditingUser(u => ({ ...u, role: e.target.value, department_id: e.target.value === 'citizen' ? null : (u.department_id || 1) }))}
                    >
                      {Object.entries(labels).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                    </select>
                  </Field>
                  {editingUser.role !== 'citizen' && (
                    <Field label="Department">
                      <select
                        value={editingUser.department_id || 1}
                        onChange={e => setEditingUser(u => ({ ...u, department_id: Number(e.target.value) }))}
                      >
                        {config.departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
                      </select>
                    </Field>
                  )}
                  <div className="span-two button-row">
                    <button type="submit" className="primary">Save access</button>
                    <button type="button" onClick={() => setEditingUser(null)}>Cancel</button>
                  </div>
                </form>
              </div>
            )}

            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>USER</th>
                    <th>ROLE</th>
                    <th>DEPARTMENT</th>
                    <th>STATUS</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {users.map(u => (
                    <tr key={u.id}>
                      <td>
                        <b>{u.name}</b>
                        <span className="cell-sub">{u.email}</span>
                      </td>
                      <td>{labels[u.role]}</td>
                      <td>{config.departments.find(d => d.id === u.department_id)?.name || 'Citizen account'}</td>
                      <td><Badge value={u.active ? 'Active' : 'Disabled'} /></td>
                      <td>
                        <div className="button-row" style={{ marginTop: 0 }}>
                          <button
                            type="button"
                            disabled={u.id === user.id}
                            onClick={() => setEditingUser({ id: u.id, name: u.name, role: u.role, department_id: u.department_id || 1 })}
                          >
                            Edit role
                          </button>
                          <button
                            type="button"
                            disabled={u.id === user.id}
                            onClick={() => {
                              if (u.active) setPendingToggle(u);
                              else mutate('/admin/users/' + u.id, 'PATCH');
                            }}
                          >
                            {u.active ? 'Deactivate' : 'Activate'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="panel intake">
            <h3>Create an account</h3>
            <form className="form-grid" onSubmit={add}>
              <Field label="Full name"><input name="name" required minLength={2} /></Field>
              <Field label="Email"><input name="email" type="email" required /></Field>
              <Field label="Initial password"><input name="password" type="password" minLength={8} required /></Field>
              <Field label="Role">
                <select name="role" value={newRole} onChange={e => setNewRole(e.target.value)}>
                  {Object.entries(labels).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </Field>
              {newRole !== 'citizen' && (
                <Field label="Department">
                  <select name="department_id">
                    {config.departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
                  </select>
                </Field>
              )}
              <div className="form-end">
                <button className="primary">Create account</button>
              </div>
            </form>
            {feedbackBanner}
          </section>
        </>
      )}
    </>
  );
}
