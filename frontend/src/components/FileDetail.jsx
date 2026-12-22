import React, { useEffect, useRef, useState } from 'react';
import { X, Sparkles, Clock, CheckCircle2, Paperclip, Upload, Download, ArrowLeft, ShieldAlert, Database, UserCheck, ArrowRightLeft, Copy } from 'lucide-react';
import { api, fileToUploadPayload, labels, reason } from '../api';
import { Badge, ConfirmBar, Field } from './UI';
import StaffCitizenPanel from './StaffCitizenPanel';
import AiShowcase from './AiShowcase';

export default function FileDetail({ id, user, config, onClose, onChange }) {
  const [file, setFile] = useState(null);
  const [tab, setTab] = useState('workflow');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  // Separate form notes so character hints & validation are unambiguous
  const [action, setAction] = useState('Review');
  const [decisionNote, setDecisionNote] = useState('');
  const [remarkNote, setRemarkNote] = useState('');
  const [moveNote, setMoveNote] = useState('');
  const [confirmMode, setConfirmMode] = useState(null); // null | 'resolve' | 'reject'
  const [uploading, setUploading] = useState(false);
  const [prefillDraft, setPrefillDraft] = useState('');
  const [prefillSignal, setPrefillSignal] = useState(0);
  const [registry, setRegistry] = useState(null);
  const [regBusy, setRegBusy] = useState(false);
  const [clrDept, setClrDept] = useState('');
  const [clrNote, setClrNote] = useState('');

  const drawerRef = useRef(null);
  const closeBtnRef = useRef(null);
  const previousFocusRef = useRef(null);

  async function load() {
    try {
      const f = await api('/files/' + id);
      setFile(f);
      setAction(f.analysis.recommended_action);
    } catch (e) {
      setError(e.message);
    }
  }

  useEffect(() => {
    previousFocusRef.current = document.activeElement;
    load();
    setConfirmMode(null);
    setError('');
    setMessage('');
    setDecisionNote('');
    setRemarkNote('');
    setMoveNote('');
    setRegistry(null);

    const focusTimer = setTimeout(() => {
      closeBtnRef.current?.focus();
    }, 10);

    const onKey = e => {
      if (e.key === 'Escape') {
        onClose();
        return;
      }
      if (e.key === 'Tab' && drawerRef.current) {
        const focusable = drawerRef.current.querySelectorAll(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        );
        if (!focusable.length) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener('keydown', onKey);
    return () => {
      clearTimeout(focusTimer);
      document.removeEventListener('keydown', onKey);
      if (previousFocusRef.current && typeof previousFocusRef.current.focus === 'function') {
        previousFocusRef.current.focus();
      }
    };
  }, [id]);

  async function requestClearance() {
    if (!clrDept || clrNote.trim().length < 5) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await api(`/files/${id}/clearances`, {
        method: 'POST',
        body: { to_department_id: Number(clrDept), note: clrNote.trim() },
      });
      setClrNote('');
      setMessage('Clearance request sent to the selected department.');
      await load();
      await onChange?.();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function saveDecision() {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await api(`/files/${id}/actions`, { method: 'POST', body: { action, note: decisionNote } });
      const savedNote = decisionNote;
      setDecisionNote('');
      setMessage(`Decision "${action}" recorded and logged in the audit trail.`);

      if (action === 'Request information' && file?.submission) {
        try {
          const draftRes = await api(`/files/${id}/ai-draft-reply`, { method: 'POST' });
          setPrefillDraft(draftRes.draft || savedNote);
        } catch {
          setPrefillDraft(savedNote);
        }
        setPrefillSignal(s => s + 1);
      }

      await load();
      await onChange();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function saveRemark() {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await api(`/files/${id}/remarks`, { method: 'POST', body: { text: remarkNote } });
      setRemarkNote('');
      setMessage('Remark saved and AI diagnosis updated.');
      await load();
      await onChange();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function moveStage(targetStage) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await api(`/files/${id}/move`, { method: 'POST', body: { stage: targetStage, note: moveNote } });
      setMoveNote('');
      setConfirmMode(null);
      setMessage(`File moved to ${targetStage}.`);
      await load();
      await onChange();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function rejectFile() {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await api(`/files/${id}/reject`, { method: 'POST', body: { note: decisionNote } });
      setDecisionNote('');
      setConfirmMode(null);
      setMessage('File closed as Rejected.');
      await load();
      await onChange();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleFileUpload(e) {
    const f = e.target.files?.[0];
    if (!f) return;
    setUploading(true);
    setError('');
    setMessage('');
    try {
      const payload = await fileToUploadPayload(f, true);
      await api(`/files/${id}/documents`, { method: 'POST', body: payload });
      setMessage(`Uploaded and parsed "${f.name}". AI diagnosis refreshed.`);
      await load();
      await onChange();
    } catch (err) {
      setError(err.message);
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  }

  async function runRegistryCheck() {
    setRegBusy(true);
    setError('');
    try {
      setRegistry(await api(`/files/${id}/registry-check`, { method: 'POST' }));
    } catch (e) {
      setError(e.message);
    } finally {
      setRegBusy(false);
    }
  }

  async function logRegistryRemark() {
    if (!registry?.checks?.length) return;
    setBusy(true);
    setError('');
    try {
      const summary = registry.checks.map(c => `[${c.registry}] ${c.status}: ${c.detail}`).join(' | ');
      await api(`/files/${id}/remarks`, { method: 'POST', body: { text: summary.slice(0, 1950) } });
      setMessage('Registry verification summary logged to internal remarks.');
      await load();
      await onChange();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  const editable = ['officer', 'clerk'].includes(user.role) && file?.status === 'Active';
  const stageIdx = file ? config.stages.indexOf(file.stage) : -1;
  const nextStage = stageIdx >= 0 && stageIdx < config.stages.length - 1 ? config.stages[stageIdx + 1] : null;
  const prevStage = stageIdx > 0 ? config.stages[stageIdx - 1] : null;
  const canMoveForward = editable && nextStage && (user.role === 'officer' || stageIdx < 2);
  const canSendBack = editable && prevStage && (user.role === 'officer' || stageIdx <= 2);

  return (
    <div className="overlay" onClick={onClose}>
      <aside
        ref={drawerRef}
        className="drawer"
        role="dialog"
        aria-modal="true"
        aria-label="File details"
        onClick={e => e.stopPropagation()}
      >
        <div className="drawer-top">
          <span>FILE INTELLIGENCE · {file?.department || 'LOADING'}</span>
          <button ref={closeBtnRef} aria-label="Close details" onClick={onClose}><X /></button>
        </div>

        {error && <div className="error" role="alert">{error}</div>}
        {message && <div className="success" role="status">{message}</div>}

        {!file ? (
          <div className="drawer-skeleton" aria-label="Loading file">
            <div className="skeleton-line lg" />
            <div className="skeleton-line md" />
            <div className="skeleton-block" />
            <div className="skeleton-block" />
          </div>
        ) : (
          <div className="drawer-content-enter">
            <h2>{file.id}</h2>
            <p>{file.title}</p>
            <div className="drawer-header-badges">
              <Badge value={file.analysis.status} />
              {file.escalated && <Badge value="Escalated" />}
              {file.single_handler_completion && <Badge value="Single-official review" />}
              {file.completed_by && (
                <span className="count">
                  {file.status === 'Rejected' ? 'Rejected' : 'Completed'} by {file.completed_by.name}
                </span>
              )}
              {file.last_decision && <span className="count">Decision: {file.last_decision}</span>}
              {file.documents?.length > 0 && (
                <span className="count"><Paperclip size={12} /> {file.documents.length} attachment{file.documents.length > 1 ? 's' : ''}</span>
              )}
            </div>

            <div className="stepper">
              {config.stages.map((s, i) => {
                const cls = i < stageIdx ? 'done' : i === stageIdx ? 'done current' : '';
                return (
                  <div key={s} className={cls}>
                    <span>{i < stageIdx ? '✓' : i + 1}</span>
                    <small>{s}</small>
                  </div>
                );
              })}
            </div>

            <div className="diagnosis-compact">
              <div className="diagnosis-compact-top">
                <div>
                  <small className="eyebrow">WHY IT MAY BE DELAYED</small>
                  <b className="capitalize" style={{ display: 'block', marginTop: 2 }}>
                    {reason(file.analysis.delay_reason)} · {Math.round(file.analysis.confidence * 100)}% match
                  </b>
                </div>
                {file.recommendation_dismissed ? (
                  <span className="count">Suggestion dismissed</span>
                ) : (
                  <span className="pill">
                    <CheckCircle2 size={14} /> Suggested action: {file.analysis.recommended_action}
                  </span>
                )}
              </div>
              <div className="diagnosis-metrics">
                <span>Time in stage: <strong>{file.analysis.dwell_hours}h (limit: {file.analysis.sla_hours}h)</strong></span>
                <span>Urgency score: <strong>{file.analysis.priority_score} / 100</strong></span>
                <span>Waiting on: <strong>{file.analysis.blocking_department || 'None'}</strong></span>
                <span>Checked: <strong>{(file.analysis.evidence_sources || []).join(', ')}</strong></span>
              </div>
              <details style={{ margin: 0 }}>
                <summary>Why this score?</summary>
                <p style={{ margin: '6px 0 0' }}>{file.analysis.explanation}</p>
                <p style={{ margin: '6px 0 0' }}>
                  Score breakdown:{' '}
                  {(() => {
                    const labels = {
                      sla: 'Time overdue',
                      impact: 'Public impact',
                      anomaly: 'Unusual delay',
                      stage: 'Key stage',
                      reason_urgency: 'Delay type',
                    };
                    const parts = Object.entries(file.analysis.score_factors || {})
                      .filter(([, v]) => v > 0)
                      .map(([k, v]) => `${labels[k] || k} (+${v})`);
                    return parts.length ? parts.join(' · ') : 'No delay points added yet';
                  })()}
                </p>
              </details>
            </div>

            {file.possible_duplicates?.length > 0 && (
              <div className="dup-banner" role="status">
                <Copy size={16} />
                <div>
                  <b>Possible duplicate filing detected</b>
                  <p>
                    Similar to{' '}
                    {file.possible_duplicates.map((d, idx) => (
                      <React.Fragment key={d.file_id}>
                        {idx > 0 ? ', ' : ''}
                        <strong>{d.file_id}</strong> ({d.title} · {Math.round(d.similarity * 100)}% match, {d.stage})
                      </React.Fragment>
                    ))}.
                    {user.role === 'clerk'
                      ? ' Add an internal remark if this is a repeat filing so the Section Officer can review or reject it.'
                      : ' Review before approving — reject if confirmed as a duplicate.'}
                  </p>
                </div>
              </div>
            )}

            <div className="drawer-tabs" role="tablist" aria-label="File sections">
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'workflow'}
                className={tab === 'workflow' ? 'active' : ''}
                onClick={() => setTab('workflow')}
              >
                Workflow &amp; Case
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'copilot'}
                className={tab === 'copilot' ? 'active' : ''}
                onClick={() => setTab('copilot')}
              >
                <Sparkles size={14} /> AI Copilot &amp; Docs ({file.documents?.length || 0})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'history'}
                className={tab === 'history' ? 'active' : ''}
                onClick={() => setTab('history')}
              >
                <Clock size={14} /> History &amp; Remarks ({file.remarks.length})
              </button>
            </div>

            {tab === 'workflow' && (
              <div className="tab-panel-enter" key="workflow">
                <StaffCitizenPanel
                  file={file}
                  user={user}
                  onChange={async () => { await load(); await onChange(); }}
                  prefillDraft={prefillDraft}
                  prefillSignal={prefillSignal}
                />

                {editable && (
                  <section className="action-form" style={{ marginTop: 12 }}>
                    <div className="drawer-header-badges" style={{ justifyContent: 'space-between', marginTop: 0, marginBottom: 10 }}>
                      <h3 style={{ margin: 0 }}>Supporting documents ({file.documents?.length || 0})</h3>
                      <label className="upload-button" style={{ padding: '7px 12px', fontSize: 12.5 }}>
                        <Upload size={14} /> {uploading ? 'Reading file…' : 'Attach & parse file'}
                        <input
                          type="file"
                          accept=".txt,.md,.csv,.json,.pdf,.docx,.png,.jpg,.jpeg,.webp"
                          onChange={handleFileUpload}
                          disabled={uploading}
                        />
                      </label>
                    </div>
                    {file.documents?.length > 0 ? (
                      <ul className="doc-list">
                        {file.documents.map(d => (
                          <li key={d.id} className="doc-item">
                            <div className="doc-item-head">
                              <div>
                                <b>{d.filename}</b>
                                <small>{Math.max(1, Math.round(d.size_bytes / 1024))} KB · {d.extraction_method}</small>
                              </div>
                              <a className="text-button" href={`/api/files/${id}/documents/${d.id}/content`}>
                                <Download size={13} /> Download
                              </a>
                            </div>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="muted" style={{ margin: 0 }}>No documents attached yet. Upload PDF, DOCX, TXT, CSV, or image files for AI analysis.</p>
                    )}
                  </section>
                )}

                {editable ? (
                  <section className="action-form">
                    <h3>{user.role === 'officer' ? 'Officer review & workflow controls' : 'Clerk workflow controls'}</h3>

                    {user.role === 'officer' && (
                      <div className="sub-action-box" style={{ marginBottom: 14 }}>
                        <h4>1. Record officer decision</h4>
                        <Field label="Decision">
                          <select
                            value={action}
                            onChange={e => {
                              const next = e.target.value;
                              setAction(next);
                              if (next !== 'Reject' && confirmMode === 'reject') setConfirmMode(null);
                            }}
                          >
                            {['Follow up', 'Request information', 'Review', 'Escalate'].map(a => (
                              <option key={a} value={a}>{a}</option>
                            ))}
                            <option value="Reject">Reject file (close permanently)</option>
                          </select>
                        </Field>
                        <Field label={action === 'Reject' ? 'Rejection reason (min 5 characters)' : 'Decision rationale (min 5 characters)'}>
                          <textarea
                            value={decisionNote}
                            onChange={e => setDecisionNote(e.target.value)}
                            placeholder={
                              action === 'Reject'
                                ? 'Explain why this file is being permanently rejected…'
                                : 'Explain your administrative decision…'
                            }
                            style={{ minHeight: 70 }}
                          />
                        </Field>
                        {decisionNote.trim().length > 0 && decisionNote.trim().length < 5 && (
                          <span className="hint-text warn">
                            {action === 'Reject' ? 'Rejection reason' : 'Decision rationale'} requires at least 5 characters ({decisionNote.trim().length}/5).
                          </span>
                        )}
                        <div className="button-row">
                          {action === 'Reject' ? (
                            <button
                              type="button"
                              className="danger-btn"
                              disabled={busy || decisionNote.trim().length < 5}
                              onClick={() => setConfirmMode('reject')}
                            >
                              <ShieldAlert size={15} /> Reject file
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="primary"
                              disabled={busy || decisionNote.trim().length < 5}
                              onClick={saveDecision}
                            >
                              Confirm decision
                            </button>
                          )}
                        </div>
                        {action === 'Reject' && confirmMode === 'reject' && (
                          <ConfirmBar
                            danger
                            title="Confirm permanent file rejection"
                            detail="Rejecting this file closes it permanently as read-only and notifies any linked citizen. This cannot be undone."
                            confirmLabel="Confirm Rejection"
                            busy={busy}
                            onConfirm={rejectFile}
                            onCancel={() => setConfirmMode(null)}
                          />
                        )}
                      </div>
                    )}

                    <div className="action-cards">
                      <div className="sub-action-box">
                        <h4>{user.role === 'officer' ? '2. Add internal remark' : '1. Add internal remark'}</h4>
                        <Field label="Remark (min 3 characters)">
                          <textarea
                            value={remarkNote}
                            onChange={e => setRemarkNote(e.target.value)}
                            placeholder="Record bottleneck, verification finding, or missing item…"
                            style={{ minHeight: 72 }}
                          />
                        </Field>
                        {remarkNote.trim().length > 0 && remarkNote.trim().length < 3 && (
                          <span className="hint-text warn">Requires at least 3 characters ({remarkNote.trim().length}/3).</span>
                        )}
                        <button
                          type="button"
                          disabled={busy || remarkNote.trim().length < 3}
                          onClick={saveRemark}
                        >
                          Add remark
                        </button>
                      </div>

                      <div className="sub-action-box">
                        <h4>{user.role === 'officer' ? '3. Advance or return stage' : '2. Advance or return stage'}</h4>
                        {canMoveForward || canSendBack ? (
                          <>
                            <Field label="Handoff note (min 3 characters)">
                              <textarea
                                value={moveNote}
                                onChange={e => setMoveNote(e.target.value)}
                                placeholder="Explain why the file is advancing or returning…"
                                style={{ minHeight: 72 }}
                              />
                            </Field>
                            {moveNote.trim().length > 0 && moveNote.trim().length < 3 && (
                              <span className="hint-text warn">Requires at least 3 characters ({moveNote.trim().length}/3).</span>
                            )}
                            <div className="button-row">
                              {canMoveForward && (
                                <button
                                  type="button"
                                  className="primary"
                                  disabled={busy || moveNote.trim().length < 3}
                                  onClick={() => {
                                    if (nextStage === 'Resolution') setConfirmMode('resolve');
                                    else moveStage(nextStage);
                                  }}
                                >
                                  Move to {nextStage}
                                </button>
                              )}
                              {canSendBack && (
                                <button
                                  type="button"
                                  disabled={busy || moveNote.trim().length < 3}
                                  onClick={() => moveStage(prevStage)}
                                >
                                  <ArrowLeft size={14} /> Return to {prevStage}
                                </button>
                              )}
                            </div>
                            {!canMoveForward && nextStage === 'Officer Approval' && (
                              <span className="hint-text">Only a Section Officer can move a file to Officer Approval.</span>
                            )}
                          </>
                        ) : (
                          <p className="muted" style={{ margin: 0 }}>
                            This file is currently in <b>{file.stage}</b>. Only a Section Officer can advance, return, or complete files at this stage.
                          </p>
                        )}
                      </div>
                    </div>

                    {confirmMode === 'resolve' && (
                      <ConfirmBar
                        title="Confirm permanent file resolution"
                        detail="Moving to Resolution permanently locks this file as read-only for both staff and citizens. Confirm resolution?"
                        confirmLabel="Confirm Resolution"
                        busy={busy}
                        onConfirm={() => moveStage('Resolution')}
                        onCancel={() => setConfirmMode(null)}
                      />
                    )}
                  </section>
                ) : (
                    <p className="muted">
                    {file.status !== 'Active'
                      ? `This file is closed (${file.status}) and is read-only.`
                      : 'Read-only monitoring view.'}
                  </p>
                )}

                <section className="panel" style={{ marginTop: 18 }}>
                  <div className="panel-heading" style={{ padding: '16px 18px' }}>
                    <div>
                      <h3 style={{ fontSize: 15 }}><ArrowRightLeft size={16} /> Cross-department clearances</h3>
                      <p style={{ fontSize: 12.5 }}>Send an actionable clearance task directly into another department&apos;s inbox.</p>
                    </div>
                    <span className="count">
                      {(file.clearances || []).filter(c => c.status === 'Pending').length} pending
                    </span>
                  </div>
                  <div style={{ padding: '0 18px 18px' }}>
                    {(file.clearances || []).length > 0 && (
                      <div className="clearance-list" style={{ padding: 0, marginBottom: 14 }}>
                        {file.clearances.map(c => (
                          <div key={c.id} className={`clearance-card compact ${c.status.toLowerCase()}`}>
                            <div className="clearance-head">
                              <div>
                                <b>To: {c.to_department}</b>
                                <small>
                                  Requested by {c.requested_by_name} ({c.requested_by_role})
                                </small>
                              </div>
                              <Badge value={c.status === 'Cleared' ? 'On track' : c.status === 'Returned' ? 'At risk' : 'In progress'} />
                            </div>
                            <p className="clearance-note">{c.request_note}</p>
                            {c.status !== 'Pending' && (
                              <p className="clearance-outcome">
                                <strong>{c.status}</strong>
                                {c.responded_by_name ? ` by ${c.responded_by_name} (${c.responded_by_role})` : ''}: {c.response_note}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    )}

                    {['clerk', 'officer'].includes(user.role) && file.status === 'Active' && (
                      <div className="sub-action-box">
                        <h4>Request clearance from another department</h4>
                        <Field label="Target department">
                          <select value={clrDept} onChange={e => setClrDept(e.target.value)}>
                            <option value="">Select department…</option>
                            {config.departments
                              .filter(d => d.id !== file.department_id)
                              .map(d => (
                                <option key={d.id} value={d.id}>{d.name}</option>
                              ))}
                          </select>
                        </Field>
                        <Field label="Clearance note (min 5 characters)">
                          <textarea
                            value={clrNote}
                            onChange={e => setClrNote(e.target.value)}
                            placeholder="Explain what NOC, tax verification, or report is needed…"
                            style={{ minHeight: 62 }}
                          />
                        </Field>
                        <button
                          type="button"
                          className="primary"
                          disabled={busy || !clrDept || clrNote.trim().length < 5}
                          onClick={requestClearance}
                        >
                          <ArrowRightLeft size={14} /> Request clearance
                        </button>
                      </div>
                    )}
                  </div>
                </section>
              </div>
            )}

            {tab === 'copilot' && (
              <div className="tab-panel-enter" key="copilot">
                <AiShowcase file={file} />
                <section className="action-form" style={{ marginTop: 18 }}>
                  <div className="drawer-header-badges" style={{ justifyContent: 'space-between', marginTop: 0, marginBottom: 10 }}>
                    <h3 style={{ margin: 0 }}><Database size={16} /> Departmental Registry Verification</h3>
                    <div className="button-row" style={{ marginTop: 0 }}>
                      <button type="button" onClick={runRegistryCheck} disabled={regBusy}>
                        {regBusy ? 'Checking registries…' : registry ? 'Re-run registry check' : 'Run registry check'}
                      </button>
                      {registry && editable && (
                        <button type="button" className="primary" onClick={logRegistryRemark} disabled={busy}>
                          Save summary to remarks
                        </button>
                      )}
                    </div>
                  </div>
                  {registry ? (
                    <>
                      <p className="muted" style={{ marginTop: 0 }}>{registry.disclaimer}</p>
                      <ul className="doc-list">
                        {registry.checks.map((c, idx) => (
                          <li key={idx} className="doc-item">
                            <div className="doc-item-head">
                              <div>
                                <b>{c.registry}</b>
                                <small>Ref: {c.reference}</small>
                              </div>
                              <Badge value={c.status.includes('Pending') || c.status.includes('Awaiting') ? 'At risk' : c.status.includes('Verified') || c.status.includes('Parsed') || c.status.includes('Active') ? 'On track' : 'Verify on record'} />
                            </div>
                            <p style={{ margin: '6px 0 0', fontSize: 12.5 }}>{c.detail}</p>
                          </li>
                        ))}
                      </ul>
                    </>
                  ) : (
                    <p className="muted" style={{ margin: 0 }}>
                      Cross-check Revenue Land/Tax Ledger, Finance PFMS Treasury, Public Works GIS, Urban Planning Zoning, Legal &amp; Compliance, and e-District document records against this file.
                    </p>
                  )}
                </section>
                <h3>Parsed file attachments ({file.documents?.length || 0})</h3>
                {file.documents?.length > 0 ? (
                  <ul className="doc-list">
                    {file.documents.map(d => (
                      <li key={d.id} className="doc-item">
                        <div className="doc-item-head">
                          <div>
                            <b>{d.filename}</b>
                            <small>
                              {Math.max(1, Math.round(d.size_bytes / 1024))} KB · {d.extraction_method} · uploaded by {d.uploader_role}
                            </small>
                          </div>
                          <a className="text-button" href={`/api/files/${id}/documents/${d.id}/content`}>
                            <Download size={13} /> Download
                          </a>
                        </div>
                        {d.extracted_text && <div className="doc-excerpt">{d.extracted_text}</div>}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="muted">No attachments uploaded to this file yet.</p>
                )}
              </div>
            )}

            {tab === 'history' && (
              <div className="tab-panel-enter" key="history">
                {file.handlers?.length > 0 && (
                  <div className={`oversight-strip${file.single_handler_completion ? ' warn' : ''}`}>
                    <div className="oversight-head">
                      <UserCheck size={15} />
                      <span>Officials involved ({file.handlers.length})</span>
                    </div>
                    <div className="oversight-pills">
                      {file.handlers.map((h, i) => (
                        <span key={i} className="count">
                          {h.name} · {labels[h.role] || h.role}
                        </span>
                      ))}
                    </div>
                    {file.single_handler_completion && (
                      <small className="oversight-note">
                        All recorded stages on this file were moved by one official without a separate verifier.
                      </small>
                    )}
                  </div>
                )}

                <h3><Clock size={17} /> Movement history</h3>
                <div className="timeline">
                  {file.movements.map((m, i) => (
                    <div key={i} style={{ '--row-i': i }}>
                      <b>{m.from_stage ? m.from_stage + ' → ' : ''}{m.to_stage}</b>
                      {m.actor_name && (
                        <span className="actor-tag">
                          {m.actor_name} · {labels[m.actor_role] || m.actor_role}
                        </span>
                      )}
                      {m.note && <p style={{ margin: '2px 0', fontSize: 12.5 }}>{m.note}</p>}
                      <small>{new Date(m.entered_at).toLocaleString()}</small>
                    </div>
                  ))}
                </div>

                <h3>Internal remarks</h3>
                {file.remarks.length ? (
                  file.remarks.map((r, i) => (
                    <div className="log-entry" style={{ '--row-i': i }} key={r.id}>
                      <p>{r.text}</p>
                      <small>
                        {r.author_name ? `${r.author_name} (${labels[r.author_role] || r.author_role}) · ` : ''}
                        {new Date(r.created_at).toLocaleString()}
                      </small>
                    </div>
                  ))
                ) : (
                  <p className="muted">No staff remarks recorded.</p>
                )}

                <h3>Officer decisions</h3>
                {file.actions.length ? (
                  file.actions.map((a, i) => (
                    <div className="log-entry" style={{ '--row-i': i }} key={i}>
                      <b>{a.officer_decision}</b>
                      <p>{a.note}</p>
                      <small>
                        {a.actor_name ? `${a.actor_name} (${labels[a.actor_role] || a.actor_role}) · ` : ''}
                        {new Date(a.created_at).toLocaleString()}
                      </small>
                    </div>
                  ))
                ) : (
                  <p className="muted">No officer decisions recorded.</p>
                )}
              </div>
            )}
          </div>
        )}
      </aside>
    </div>
  );
}
