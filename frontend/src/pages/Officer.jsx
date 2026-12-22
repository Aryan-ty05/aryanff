import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Clock, Files, CheckCircle2, ArrowRight, FileCheck2, History } from 'lucide-react';
import { api } from '../api';
import { Badge, Empty, Stat } from '../components/UI';
import FileTable from '../components/FileTable';
import QueueCopilot from '../components/QueueCopilot';
import ClearanceInbox from '../components/ClearanceInbox';

export default function Officer({ files, config, onSelect, onNavigate, view }) {
  const [bucket, setBucket] = useState('all');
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
  const breached = useMemo(() => active.filter(f => f.analysis.status === 'Breached'), [active]);
  const risk = useMemo(() => active.filter(f => f.analysis.status === 'At risk'), [active]);
  const closedFiles = useMemo(() => files.filter(f => f.status !== 'Active'), [files]);
  const approvalQueue = useMemo(() => active.filter(f => f.stage === 'Officer Approval'), [active]);
  const clerkVerifiedQueue = useMemo(() => active.filter(f => f.clerk_verified), [active]);
  const escalatedQueue = useMemo(() => active.filter(f => f.escalated), [active]);
  const waitingQueue = useMemo(
    () => active.filter(f => f.analysis.blocking_department || f.analysis.delay_reason === 'missing_info'),
    [active]
  );

  const sig = files.map(f => `${f.id}:${f.stage}:${f.status}:${f.analysis.priority_score}`).join('|');

  if (view === 'queue') {
    const buckets = [
      { id: 'all', label: 'All active', count: active.length, rows: active, title: 'All active files in your department' },
      { id: 'verified', label: 'Clerk verified', count: clerkVerifiedQueue.length, rows: clerkVerifiedQueue, title: 'Active files verified by a clerk' },
      { id: 'approval', label: 'Ready for approval', count: approvalQueue.length, rows: approvalQueue, title: 'Files awaiting Officer Approval' },
      { id: 'clearances', label: 'Incoming clearances', count: pendingClearances.length },
      { id: 'overdue', label: 'Overdue', count: breached.length, rows: breached, title: 'Overdue files past their stage time limit' },
      { id: 'escalated', label: 'Escalated', count: escalatedQueue.length, rows: escalatedQueue, title: 'Escalated active files' },
      { id: 'waiting', label: 'Waiting on others', count: waitingQueue.length, rows: waitingQueue, title: 'Waiting on external departments or citizen info' },
    ];
    const current = buckets.find(b => b.id === bucket) || buckets[0];

    return (
      <>
        <div className="queue-tabs" role="tablist" aria-label="Action queue filters">
          {buckets.map(b => (
            <button
              key={b.id}
              type="button"
              role="tab"
              aria-selected={current.id === b.id}
              className={current.id === b.id ? 'queue-tab active' : 'queue-tab'}
              onClick={() => setBucket(b.id)}
            >
              <span>{b.label}</span>
              <span className="queue-tab-count">{b.count}</span>
            </button>
          ))}
        </div>

        {current.id === 'clearances' ? (
          <ClearanceInbox clearances={clearances} onUpdated={loadClearances} />
        ) : (
          <FileTable
            files={current.rows}
            onSelect={onSelect}
            title={current.title}
            resetKey={`${view}-${current.id}`}
            stages={config.stages}
            allowResolvedFilter={false}
            showClerkStatus
          />
        )}
      </>
    );
  }

  return (
    <>
      <div className="stats">
        <Stat label="Active files" value={active.length} description="Currently in progress" icon={Files} tone="info" />
        <Stat label="Overdue" value={breached.length} description="Past stage time limit" icon={AlertTriangle} tone="danger" />
        <Stat label="Nearing limit" value={risk.length} description="Act before deadline" icon={Clock} tone="warning" />
        <Stat label="Closed files" value={closedFiles.length} description="Resolved or rejected" icon={CheckCircle2} tone="success" />
      </div>

      <QueueCopilot onSelect={onSelect} breachedCount={breached.length} filesSignature={sig} />

      <div className="charts">
        <section className="panel">
          <div className="panel-heading">
            <div>
              <h3><FileCheck2 size={17} /> Ready for your approval</h3>
              <p>Active files currently at the Officer Approval stage</p>
            </div>
            <button
              type="button"
              className="text-button"
              onClick={() => {
                setBucket('approval');
                onNavigate?.('queue');
              }}
            >
              Open queue <ArrowRight size={13} />
            </button>
          </div>

          {approvalQueue.length ? (
            <div className="overview-list">
              {approvalQueue.slice(0, 5).map((f, idx) => (
                <button
                  key={f.id}
                  type="button"
                  className="overview-row"
                  style={{ '--row-i': idx }}
                  onClick={() => onSelect(f.id)}
                >
                  <div>
                    <b>{f.id}</b>
                    <span>{f.title}</span>
                    <small>{f.analysis.dwell_hours}h in stage (limit: {f.analysis.sla_hours}h)</small>
                    <span className={`verify-pill ${f.clerk_verified ? 'ok' : 'pending'}`}>
                      {f.clerk_verified ? '✓ Clerk verified' : 'No clerk check'}
                    </span>
                  </div>
                  <Badge value={f.analysis.status} />
                </button>
              ))}
            </div>
          ) : (
            <Empty>No files are waiting at Officer Approval right now.</Empty>
          )}
        </section>

        <section className="panel">
          <div className="panel-heading">
            <div>
              <h3><History size={17} /> Completed &amp; closed files</h3>
              <p>Finalized files in your department (read-only archive)</p>
            </div>
            <span className="count">{closedFiles.length} closed</span>
          </div>

          {closedFiles.length ? (
            <div className="overview-list">
              {closedFiles.slice(0, 5).map((f, idx) => (
                <button
                  key={f.id}
                  type="button"
                  className="overview-row"
                  style={{ '--row-i': idx }}
                  onClick={() => onSelect(f.id)}
                >
                  <div>
                    <b>{f.id}</b>
                    <span>{f.title}</span>
                    <small>
                      {f.last_decision ? `Last decision: ${f.last_decision}` : `Stage: ${f.stage}`}
                    </small>
                  </div>
                  <Badge value={f.status} />
                </button>
              ))}
            </div>
          ) : (
            <Empty>No completed or rejected files yet.</Empty>
          )}
        </section>
      </div>
    </>
  );
}
