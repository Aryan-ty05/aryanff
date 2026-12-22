import React, { useEffect, useMemo, useState } from 'react';
import { Search, SlidersHorizontal, FileText, ArrowUpDown, Paperclip, AlertCircle } from 'lucide-react';
import { reason } from '../api';
import { Badge, Empty } from './UI';

const PAGE_SIZE = 10;

export default function FileTable({
  files,
  onSelect,
  title = 'File register',
  resetKey = '',
  showDepartmentFilter = false,
  showClerkStatus = false,
  departments = [],
  stages = [],
  allowResolvedFilter = true,
}) {
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('All statuses');
  const [stageFilter, setStageFilter] = useState('All stages');
  const [deptFilter, setDeptFilter] = useState('All departments');
  const [sortBy, setSortBy] = useState('priority');
  const [sortDir, setSortDir] = useState('desc');
  const [page, setPage] = useState(1);

  useEffect(() => {
    setStatus('All statuses');
    setStageFilter('All stages');
    setDeptFilter('All departments');
    setPage(1);
  }, [resetKey]);

  const statusOptions = allowResolvedFilter
    ? ['All statuses', 'Breached', 'At risk', 'On track', 'Resolved', 'Rejected']
    : ['All statuses', 'Breached', 'At risk', 'On track'];

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return files.filter(f => {
      if (q && !(f.id + ' ' + f.title + ' ' + f.department).toLowerCase().includes(q)) return false;
      if (status !== 'All statuses' && f.analysis.status !== status) return false;
      if (stageFilter !== 'All stages' && f.stage !== stageFilter) return false;
      if (showDepartmentFilter && deptFilter !== 'All departments' && f.department !== deptFilter) return false;
      return true;
    });
  }, [files, query, status, stageFilter, deptFilter, showDepartmentFilter]);

  const sorted = useMemo(() => {
    const copy = [...filtered];
    const dir = sortDir === 'asc' ? 1 : -1;
    copy.sort((a, b) => {
      if (sortBy === 'id') return a.id.localeCompare(b.id) * dir;
      if (sortBy === 'dwell') return (a.analysis.dwell_hours - b.analysis.dwell_hours) * dir;
      if (sortBy === 'status') return a.analysis.status.localeCompare(b.analysis.status) * dir;
      return (a.analysis.priority_score - b.analysis.priority_score) * dir;
    });
    return copy;
  }, [filtered, sortBy, sortDir]);

  const totalPages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageRows = sorted.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  function toggleSort(col) {
    if (sortBy === col) {
      setSortDir(d => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(col);
      setSortDir(col === 'priority' || col === 'dwell' ? 'desc' : 'asc');
    }
    setPage(1);
  }

  return (
    <section className="panel">
      <div className="panel-heading">
        <div>
          <h3>{title}</h3>
          <p>Prioritised by urgency, impact, stage duration and recorded decisions</p>
        </div>
        <span className="count">{sorted.length} files</span>
      </div>

      <div className="filters">
        <div className="search">
          <Search size={18} />
          <input
            aria-label="Search files"
            placeholder="Search by file ID, title or department…"
            value={query}
            onChange={e => { setQuery(e.target.value); setPage(1); }}
          />
        </div>
        <SlidersHorizontal size={17} />
        <select aria-label="Filter by status" value={status} onChange={e => { setStatus(e.target.value); setPage(1); }}>
          {statusOptions.map(s => <option key={s}>{s}</option>)}
        </select>
        {stages.length > 0 && (
          <select aria-label="Filter by stage" value={stageFilter} onChange={e => { setStageFilter(e.target.value); setPage(1); }}>
            <option>All stages</option>
            {stages.map(s => <option key={s}>{s}</option>)}
          </select>
        )}
        {showDepartmentFilter && departments.length > 0 && (
          <select aria-label="Filter by department" value={deptFilter} onChange={e => { setDeptFilter(e.target.value); setPage(1); }}>
            <option>All departments</option>
            {departments.map(d => <option key={d.id}>{d.name}</option>)}
          </select>
        )}
      </div>

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>
                <button type="button" className="sort-btn" onClick={() => toggleSort('id')}>
                  FILE / SUBJECT <ArrowUpDown size={12} />
                </button>
              </th>
              <th>
                <button type="button" className="sort-btn" onClick={() => toggleSort('dwell')}>
                  CURRENT STAGE <ArrowUpDown size={12} />
                </button>
              </th>
              <th>PROBABLE DELAY &amp; DECISION</th>
              <th>
                <button type="button" className="sort-btn" onClick={() => toggleSort('priority')}>
                  PRIORITY <ArrowUpDown size={12} />
                </button>
              </th>
              <th>
                <button type="button" className="sort-btn" onClick={() => toggleSort('status')}>
                  SLA STATUS <ArrowUpDown size={12} />
                </button>
              </th>
              <th></th>
            </tr>
          </thead>
          <tbody key={`${safePage}-${sortBy}-${sortDir}-${status}-${stageFilter}-${deptFilter}`}>
            {pageRows.map((f, idx) => (
              <tr key={f.id} className="row-enter" style={{ '--row-i': idx }}>
                <td>
                  <button className="file-link" onClick={() => onSelect(f.id)}>
                    <FileText size={16} />{f.id}
                  </button>
                  <span className="cell-sub">{f.title}</span>
                  {(f.submission_kind || f.document_count > 0) && (
                    <span className="cell-sub">
                      {f.submission_kind ? `${f.submission_kind} · ${f.submission_channel}` : ''}
                      {f.submission_kind && f.document_count > 0 ? ' · ' : ''}
                      {f.document_count > 0 && <><Paperclip size={11} /> {f.document_count} doc{f.document_count > 1 ? 's' : ''}</>}
                    </span>
                  )}
                  {showClerkStatus && f.status === 'Active' && (
                    <div className="inline-pills">
                      <span className={`verify-pill ${f.clerk_verified ? 'ok' : 'pending'}`}>
                        {f.clerk_verified ? '✓ Clerk verified' : 'No clerk check'}
                      </span>
                      {f.pending_clearances > 0 && (
                        <span className="verify-pill clr">
                          ⇄ {f.pending_clearances} clearance{f.pending_clearances > 1 ? 's' : ''}
                        </span>
                      )}
                      {f.duplicate_match && (
                        <span className="verify-pill dup" title={`Similar to ${f.duplicate_match.file_id}: ${f.duplicate_match.title}`}>
                          Similar: {f.duplicate_match.file_id}
                        </span>
                      )}
                    </div>
                  )}
                </td>
                <td>
                  {f.stage}
                  <span className="cell-sub">{f.analysis.dwell_hours}h / {f.analysis.sla_hours}h SLA</span>
                </td>
                <td>
                  <span className="capitalize">{reason(f.analysis.delay_reason)}</span>
                  <span className="cell-sub">
                    {f.analysis.blocking_department || f.department}
                    {f.last_decision ? ` · Decision: ${f.last_decision}` : ' · No decision yet'}
                  </span>
                  {f.escalated && (
                    <span className="cell-sub" style={{ color: '#91651f', fontWeight: 600 }}>
                      <AlertCircle size={11} /> Escalated
                    </span>
                  )}
                </td>
                <td>
                  <b className={f.analysis.priority_score >= 70 ? 'score high' : 'score'}>{f.analysis.priority_score}</b>
                  <span className="score-track">
                    <i
                      className={f.analysis.priority_score >= 70 ? 'high' : f.analysis.priority_score >= 45 ? 'mid' : 'low'}
                      style={{ '--target-w': f.analysis.priority_score + '%' }}
                    />
                  </span>
                </td>
                <td><Badge value={f.analysis.status} /></td>
                <td><button className="text-button" onClick={() => onSelect(f.id)}>View</button></td>
              </tr>
            ))}
          </tbody>
        </table>
        {!pageRows.length && <Empty>No files match these filters.</Empty>}
      </div>

      {sorted.length > PAGE_SIZE && (
        <div className="pagination">
          <small>
            Showing {(safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, sorted.length)} of {sorted.length} files
          </small>
          <div className="button-row" style={{ marginTop: 0 }}>
            <button type="button" disabled={safePage <= 1} onClick={() => setPage(p => Math.max(1, p - 1))}>Previous</button>
            <button type="button" disabled={safePage >= totalPages} onClick={() => setPage(p => Math.min(totalPages, p + 1))}>Next</button>
          </div>
        </div>
      )}
    </section>
  );
}
