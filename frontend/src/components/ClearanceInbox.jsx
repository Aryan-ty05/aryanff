import React, { useState } from 'react';
import { ArrowRightLeft, CheckCircle2, RotateCcw, Download, Upload, Paperclip, X } from 'lucide-react';
import { api, fileToUploadPayload } from '../api';
import { Badge, Empty } from './UI';

export default function ClearanceInbox({ clearances = [], onUpdated }) {
  const [notes, setNotes] = useState({});
  const [uploads, setUploads] = useState({});
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const sorted = [...clearances].sort((a, b) => {
    if (a.status === 'Pending' && b.status !== 'Pending') return -1;
    if (a.status !== 'Pending' && b.status === 'Pending') return 1;
    return b.id - a.id;
  });

  async function handleFilePick(reqId, e) {
    const picked = Array.from(e.target.files || []).slice(0, 3);
    e.target.value = '';
    if (!picked.length) return;
    setError('');
    try {
      const encoded = await Promise.all(picked.map(fileToUploadPayload));
      setUploads(prev => ({
        ...prev,
        [reqId]: [...(prev[reqId] || []), ...encoded].slice(0, 3),
      }));
    } catch (err) {
      setError(err.message);
    }
  }

  function removeUpload(reqId, idx) {
    setUploads(prev => ({
      ...prev,
      [reqId]: (prev[reqId] || []).filter((_, i) => i !== idx),
    }));
  }

  async function respond(req, status) {
    const response_note = (notes[req.id] || '').trim();
    if (response_note.length < 3) {
      setError('Please enter a response note (at least 3 characters).');
      return;
    }
    setBusyId(req.id);
    setError('');
    setMessage('');
    try {
      await api(`/clearances/${req.id}/respond`, {
        method: 'POST',
        body: { status, response_note, documents: uploads[req.id] || [] },
      });
      setNotes(prev => ({ ...prev, [req.id]: '' }));
      setUploads(prev => ({ ...prev, [req.id]: [] }));
      setMessage(
        status === 'Cleared'
          ? `Cleared ${req.file_id} for ${req.from_department}.`
          : `Returned ${req.file_id} to ${req.from_department}.`
      );
      await onUpdated?.();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="panel">
      <div className="panel-heading">
        <div>
          <h3><ArrowRightLeft size={17} /> Incoming cross-department clearances</h3>
          <p>Review case details and supporting documents, attach your NOC or report, and clear or return.</p>
        </div>
        <span className="count">{clearances.filter(c => c.status === 'Pending').length} pending</span>
      </div>

      {error && <div className="error" style={{ margin: '0 22px 14px' }} role="alert">{error}</div>}
      {message && <div className="success" style={{ margin: '0 22px 14px' }} role="status">{message}</div>}

      <div className="clearance-list">
        {sorted.length ? (
          sorted.map(req => {
            const noteVal = notes[req.id] || '';
            const filesVal = uploads[req.id] || [];
            const busy = busyId === req.id;
            const docs = req.documents || [];
            return (
              <div key={req.id} className={`clearance-card ${req.status.toLowerCase()}`}>
                <div className="clearance-head">
                  <div>
                    <b>{req.file_id} · {req.file_title}</b>
                    <small>
                      From <strong>{req.from_department}</strong>
                      {req.file_stage ? ` · Stage: ${req.file_stage}` : ''}
                      {req.file_impact ? ` · Impact: ${req.file_impact}` : ''}
                      {req.requested_by_name ? ` · Requested by ${req.requested_by_name} (${req.requested_by_role})` : ''}
                    </small>
                  </div>
                  <Badge value={req.status === 'Cleared' ? 'On track' : req.status === 'Returned' ? 'At risk' : 'In progress'} />
                </div>

                <p className="clearance-note"><strong>Request:</strong> {req.request_note}</p>

                <details className="clearance-details" open={req.status === 'Pending'}>
                  <summary>
                    Case details &amp; attachments ({docs.length})
                  </summary>
                  <div className="clearance-details-body">
                    {(req.submission_kind || req.applicant_name) && (
                      <small className="clearance-meta">
                        {req.submission_kind && <><strong>Type:</strong> {req.submission_kind} · </>}
                        {req.applicant_name && <><strong>Applicant:</strong> {req.applicant_name}</>}
                      </small>
                    )}
                    {req.submission_description ? (
                      <p className="clearance-desc">{req.submission_description}</p>
                    ) : (
                      <p className="muted" style={{ margin: '2px 0 6px', fontSize: 12.5 }}>
                        No citizen description attached to this internal file.
                      </p>
                    )}
                    {docs.length > 0 ? (
                      <div className="clearance-docs">
                        {docs.map(d => (
                          <a
                            key={d.id}
                            className="clearance-doc-link"
                            href={`/api/files/${req.file_id}/documents/${d.id}/content`}
                          >
                            <Paperclip size={13} />
                            <span>{d.filename}</span>
                            <small>{Math.max(1, Math.round((d.size_bytes || 0) / 1024))} KB · {d.uploader_role}</small>
                            <Download size={13} />
                          </a>
                        ))}
                      </div>
                    ) : (
                      <small className="muted">No supporting documents uploaded yet.</small>
                    )}
                  </div>
                </details>

                {req.status === 'Pending' ? (
                  <div className="clearance-respond-box">
                    <div className="clearance-reply">
                      <input
                        type="text"
                        placeholder="Add clearance confirmation or reason for returning (min 3 chars)…"
                        value={noteVal}
                        onChange={e => setNotes(prev => ({ ...prev, [req.id]: e.target.value }))}
                      />
                      <label className="upload-chip-btn">
                        <Upload size={14} />
                        <span>Attach file</span>
                        <input
                          type="file"
                          multiple
                          accept=".pdf,.docx,.txt,.csv,.json,.md"
                          hidden
                          disabled={busy || filesVal.length >= 3}
                          onChange={e => handleFilePick(req.id, e)}
                        />
                      </label>
                    </div>
                    {filesVal.length > 0 && (
                      <div className="clearance-picked-files">
                        {filesVal.map((f, idx) => (
                          <span key={`${f.filename}-${idx}`} className="picked-file-chip">
                            <Paperclip size={12} /> {f.filename}
                            <button type="button" onClick={() => removeUpload(req.id, idx)} aria-label={`Remove ${f.filename}`}>
                              <X size={12} />
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                    <div className="button-row" style={{ marginTop: 10 }}>
                      <button
                        type="button"
                        className="primary"
                        disabled={busy || noteVal.trim().length < 3}
                        onClick={() => respond(req, 'Cleared')}
                      >
                        <CheckCircle2 size={14} /> Clear request
                      </button>
                      <button
                        type="button"
                        disabled={busy || noteVal.trim().length < 3}
                        onClick={() => respond(req, 'Returned')}
                      >
                        <RotateCcw size={14} /> Return
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="clearance-outcome">
                    <strong>{req.status}</strong>
                    {req.responded_by_name ? ` by ${req.responded_by_name} (${req.responded_by_role})` : ''}: {req.response_note}
                  </p>
                )}
              </div>
            );
          })
        ) : (
          <Empty>No incoming clearance requests for your department right now.</Empty>
        )}
      </div>
    </section>
  );
}
