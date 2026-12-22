import React, { useEffect, useMemo, useState } from 'react';
import { Plus, FileCheck, Files, CheckCircle2 } from 'lucide-react';
import { api } from '../api';
import { Field, Stat } from '../components/UI';
import { SubmissionForm, Receipt } from '../components/CitizenServices';
import FileTable from '../components/FileTable';
import ClearanceInbox from '../components/ClearanceInbox';

function localDatetimeMax() {
  const now = new Date();
  now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
  return now.toISOString().slice(0, 16);
}

export default function Clerk({ files, user, config, onSelect, onChange, view }) {
  const [receipt, setReceipt] = useState(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [bucket, setBucket] = useState('verify');
  const [clearances, setClearances] = useState([]);

  async function loadClearances() {
    try {
      setClearances(await api('/clearances?box=incoming'));
    } catch {
      setClearances([]);
    }
  }

  useEffect(() => {
    loadClearances();
  }, [files.length, view]);

  const pendingClearances = useMemo(() => clearances.filter(c => c.status === 'Pending'), [clearances]);

  const active = useMemo(() => files.filter(f => f.status === 'Active'), [files]);
  const toVerify = useMemo(
    () => active.filter(f => !f.clerk_verified && (f.stage === 'Submission' || f.stage === 'Verification')),
    [active]
  );
  const handedOff = useMemo(() => active.filter(f => f.clerk_verified), [active]);

  async function submit(e) {
    e.preventDefault();
    const form = e.currentTarget;
    const d = Object.fromEntries(new FormData(form));
    const parsedDate = new Date(d.entered_at);
    if (!d.entered_at || Number.isNaN(parsedDate.getTime())) {
      setError('Please enter a valid stage entry date and time.');
      return;
    }
    if (parsedDate > new Date()) {
      setError('Stage entry time cannot be in the future.');
      return;
    }

    setBusy(true);
    setError('');
    setMessage('');
    try {
      await api('/files', {
        method: 'POST',
        body: { ...d, department_id: Number(d.department_id), entered_at: parsedDate.toISOString() },
      });
      form.reset();
      setMessage('File registered and analysed successfully.');
      await onChange();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  if (view === 'assisted') {
    return receipt ? (
      <Receipt record={receipt} onDone={() => setReceipt(null)} />
    ) : (
      <SubmissionForm
        assisted
        config={config}
        departmentId={user.department_id}
        onCreated={r => {
          setReceipt(r);
          onChange();
        }}
      />
    );
  }

  return (
    <>
      <div className="stats three">
        <Stat label="Needs verification" value={toVerify.length} description="Untouched incoming files" icon={Files} tone="warning" />
        <Stat label="Verified / active" value={handedOff.length} description="Checked and handed off" icon={FileCheck} tone="info" />
        <Stat label="Completed" value={files.filter(f => f.status !== 'Active').length} description="Resolved or rejected" icon={CheckCircle2} tone="success" />
      </div>

      {view === 'intake' && (
        <section className="panel intake">
          <div className="panel-heading">
            <div>
              <h3>Register a government file</h3>
              <p>Register a new file and start its intelligence trail.</p>
            </div>
            <Plus />
          </div>
          <form onSubmit={submit} className="form-grid">
            <Field label="File ID">
              <input name="id" placeholder="GOV-2026-0101" pattern="GOV-[0-9]{4}-[0-9]{4,8}" required />
            </Field>
            <Field label="Subject">
              <input name="title" placeholder="Application subject" minLength={3} maxLength={160} required />
            </Field>
            <Field label="Department">
              <select name="department_id" defaultValue={user.department_id}>
                {config.departments.filter(d => d.id === user.department_id).map(d => (
                  <option key={d.id} value={d.id}>{d.name}</option>
                ))}
              </select>
            </Field>
            <Field label="Current stage">
              <select name="stage">{config.stages.map(s => <option key={s}>{s}</option>)}</select>
            </Field>
            <Field label="Stage entry time">
              <input name="entered_at" type="datetime-local" max={localDatetimeMax()} required />
            </Field>
            <Field label="Public impact">
              <select name="impact">
                <option>Normal</option>
                <option>High</option>
                <option>Critical</option>
              </select>
            </Field>
            <div className="span-two">
              <Field label="Initial remark">
                <textarea name="remark" placeholder="Record missing information, dependencies or verification status…" maxLength={2000} />
              </Field>
            </div>
            <div className="button-row span-two">
              <button className="primary" disabled={busy}>Register and analyse</button>
            </div>
          </form>

          {error && <div className="error" role="alert">{error}</div>}
          {message && <div className="success" role="status">{message}</div>}
        </section>
      )}

      {(() => {
        const tabs = [
          { id: 'verify', label: 'Needs verification', count: toVerify.length, rows: toVerify, title: 'Untouched files awaiting clerk verification' },
          { id: 'clearances', label: 'Incoming clearances', count: pendingClearances.length },
          { id: 'verified', label: 'Verified / Handed off', count: handedOff.length, rows: handedOff, title: 'Active files already checked by a clerk' },
          { id: 'all', label: 'All files', count: files.length, rows: files, title: 'Department file register' },
        ];
        const current = tabs.find(t => t.id === bucket) || tabs[0];
        return (
          <>
            <div className="queue-tabs" role="tablist" aria-label="Clerk worklist filters">
              {tabs.map(t => (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={current.id === t.id}
                  className={current.id === t.id ? 'queue-tab active' : 'queue-tab'}
                  onClick={() => setBucket(t.id)}
                >
                  <span>{t.label}</span>
                  <span className="queue-tab-count">{t.count}</span>
                </button>
              ))}
            </div>
            {current.id === 'clearances' ? (
              <ClearanceInbox
                clearances={clearances}
                onUpdated={async () => {
                  await loadClearances();
                  await onChange?.();
                }}
              />
            ) : (
              <FileTable
                files={current.rows}
                onSelect={onSelect}
                title={current.title}
                resetKey={`${view}-${current.id}`}
                stages={config.stages}
                showClerkStatus
              />
            )}
          </>
        );
      })()}
    </>
  );
}
