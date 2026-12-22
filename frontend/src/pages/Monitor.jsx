import React, { useEffect, useState } from 'react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, PieChart, Pie, Cell, Legend } from 'recharts';
import { Files, Activity, ShieldCheck, AlertTriangle, Calendar, ArrowRightLeft } from 'lucide-react';
import { Stat, Badge, Empty } from '../components/UI';
import { api, reason } from '../api';
import FileTable from '../components/FileTable';
import QueueCopilot from '../components/QueueCopilot';

export default function Monitor({ files, config, onSelect, view }) {
  const [escalations, setEscalations] = useState([]);
  const [holidayData, setHolidayData] = useState(null);

  useEffect(() => {
    api('/escalations').then(setEscalations).catch(() => setEscalations([]));
  }, [files.length, view]);

  useEffect(() => {
    api('/integrations/holidays?year=2026&country=IN').then(setHolidayData).catch(() => setHolidayData(null));
  }, []);

  const active = files.filter(f => f.status === 'Active');
  const breached = active.filter(f => f.analysis.status === 'Breached');
  const causes = Object.entries(
    active.reduce((a, f) => {
      const k = reason(f.analysis.delay_reason);
      a[k] = (a[k] || 0) + 1;
      return a;
    }, {})
  ).map(([name, value]) => ({ name, value }));

  const departments = config.departments.map(d => ({
    name: d.name,
    active: active.filter(f => f.department_id === d.id).length,
    breached: breached.filter(f => f.department_id === d.id).length,
  }));

  const [selectedPair, setSelectedPair] = useState(null);
  const deptNames = config.departments.map(d => d.name);
  const crossDeptFiles = active.filter(
    f => f.analysis?.blocking_department && f.analysis.blocking_department !== f.department
  );
  const matrixMap = {};
  for (const f of crossDeptFiles) {
    const key = `${f.department}||${f.analysis.blocking_department}`;
    if (!matrixMap[key]) matrixMap[key] = [];
    matrixMap[key].push(f);
  }
  const selectedFiles = selectedPair ? matrixMap[`${selectedPair.from}||${selectedPair.to}`] || [] : [];

  const sig = files.map(f => `${f.id}:${f.stage}:${f.status}:${f.analysis.priority_score}`).join('|');

  return (
    <>
      <div className="stats">
        <Stat label="Total files" value={files.length} description="Across all departments" icon={Files} tone="teal" />
        <Stat label="Active backlog" value={active.length} description="Awaiting workflow completion" icon={Activity} tone="info" />
        <Stat
          label="Within stage SLA"
          value={(active.length ? Math.round(((active.length - breached.length) / active.length) * 100) : 100) + '%'}
          description="Snapshot of active files only"
          icon={ShieldCheck}
          tone="success"
        />
        <Stat label="Breached files" value={breached.length} description="Across configured stage limits" icon={AlertTriangle} tone="danger" />
      </div>

      {view === 'analytics' && (
        <QueueCopilot onSelect={onSelect} breachedCount={breached.length} filesSignature={sig} />
      )}

      <div className="charts">
        <section className="panel">
          <div className="panel-heading">
            <div>
              <h3>Department backlog</h3>
              <p>Active files and stage SLA breaches</p>
            </div>
          </div>
          <ResponsiveContainer width="100%" height={285}>
            <BarChart data={departments} margin={{ right: 24, left: 0, bottom: 10 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="name" />
              <YAxis allowDecimals={false} />
              <Tooltip />
              <Legend />
              <Bar dataKey="active" name="Active files" fill="#4d908a" radius={[6, 6, 0, 0]} />
              <Bar dataKey="breached" name="Breached" fill="#c48752" radius={[6, 6, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </section>

        <section className="panel">
          <div className="panel-heading">
            <div>
              <h3>Probable delay causes</h3>
              <p>Built-in ML classification of active files</p>
            </div>
          </div>
          <ResponsiveContainer width="100%" height={285}>
            <PieChart>
              <Pie data={causes} dataKey="value" innerRadius={65} outerRadius={95} paddingAngle={4}>
                {causes.map((c, i) => (
                  <Cell key={c.name} fill={['#4d908a', '#c28e49', '#7780b3', '#bd7a62', '#6291a0'][i % 5]} />
                ))}
              </Pie>
              <Tooltip />
              <Legend />
            </PieChart>
          </ResponsiveContainer>
        </section>
      </div>

      <section className="panel">
        <div className="panel-heading">
          <div>
            <h3><ArrowRightLeft size={17} /> Cross-department dependency matrix</h3>
            <p>Row = file owner department · Column = department it is waiting on. Click any highlighted cell to see the files.</p>
          </div>
          <span className="count">{crossDeptFiles.length} waiting handoffs</span>
        </div>
        <div className="dep-matrix-wrap">
          <table className="dep-matrix">
            <thead>
              <tr>
                <th>Owner \ Waiting on</th>
                {deptNames.map(col => (
                  <th key={col}>{col}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {deptNames.map(row => (
                <tr key={row}>
                  <td className="dep-matrix-rowhead">{row}</td>
                  {deptNames.map(col => {
                    if (row === col) {
                      return <td key={col} className="dep-cell self">—</td>;
                    }
                    const items = matrixMap[`${row}||${col}`] || [];
                    const isSelected = selectedPair?.from === row && selectedPair?.to === col;
                    const cls = items.length >= 2 ? 'hot' : items.length === 1 ? 'warm' : 'zero';
                    return (
                      <td key={col} className={`dep-cell ${cls} ${isSelected ? 'selected' : ''}`}>
                        {items.length ? (
                          <button
                            type="button"
                            className="dep-cell-btn"
                            title={`${row} waiting on ${col}: ${items.map(f => f.id).join(', ')}`}
                            onClick={() => setSelectedPair(isSelected ? null : { from: row, to: col })}
                          >
                            {items.length}
                          </button>
                        ) : (
                          <span>0</span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {selectedPair && selectedFiles.length > 0 && (
          <div className="dep-matrix-detail">
            <div className="dep-matrix-detail-head">
              <b>{selectedPair.from} waiting on {selectedPair.to} ({selectedFiles.length})</b>
              <button type="button" className="text-button" onClick={() => setSelectedPair(null)}>Clear</button>
            </div>
            <div className="file-chip-row">
              {selectedFiles.map(f => (
                <button key={f.id} type="button" className="mini-file-chip" onClick={() => onSelect(f.id)}>
                  {f.id} · {f.title}
                </button>
              ))}
            </div>
          </div>
        )}
      </section>

      <section className="panel">
        <div className="panel-heading">
          <div>
            <h3>Escalated files</h3>
            <p>Cases explicitly escalated by section officers across departments</p>
          </div>
          <span className="count">{escalations.length} escalated</span>
        </div>
        {escalations.length ? (
          escalations.slice(0, 6).map(e => (
            <button key={e.id} className="alert-row" onClick={() => onSelect(e.file_id)}>
              <AlertTriangle size={18} />
              <div>
                <b>{e.file_id} · {e.title}</b>
                <p>{e.department} · {e.stage} — {e.note}</p>
              </div>
              <Badge value={e.status === 'Active' ? 'Escalated' : e.status} />
              <small>{new Date(e.created_at).toLocaleString()}</small>
            </button>
          ))
        ) : (
          <Empty>No escalations recorded yet.</Empty>
        )}
      </section>

      {view === 'reports' && (
        <section className="panel report-panel">
          <div>
            <h3>Export the current monitoring snapshot</h3>
            <p>File-level title, department, stage, SLA status, impact, priority, delay cause, recommended action and escalation status in CSV format.</p>
          </div>
          <a className="primary" href="/api/reports.csv">Download report</a>
        </section>
      )}

      {(() => {
        const holidays = holidayData?.holidays || [];
        const todayStr = new Date().toISOString().slice(0, 10);
        const todayMs = new Date(`${todayStr}T00:00:00Z`).getTime();
        const enriched = holidays.map(h => {
          const hMs = new Date(`${h.date}T00:00:00Z`).getTime();
          const daysAway = Math.round((hMs - todayMs) / 86400000);
          return { ...h, daysAway, upcoming: daysAway >= 0 };
        });
        const upcoming = enriched.filter(h => h.upcoming);
        const past = enriched.filter(h => !h.upcoming);
        const nextHoliday = upcoming[0];
        const ordered = [...upcoming, ...past];
        return (
          <section className="panel">
            <div className="panel-heading">
              <div>
                <h3><Calendar size={17} /> 2026 Gazetted Holiday Calendar (IN)</h3>
                <p>Official non-working office days for SLA planning (advisory reference).</p>
              </div>
              <span className="count">2026 · India</span>
            </div>
            {ordered.length ? (
              <div className="holiday-wrap">
                {nextHoliday && (
                  <div className="holiday-next">
                    <b>Next holiday: {nextHoliday.localName || nextHoliday.name}</b>
                    <span>
                      {new Date(`${nextHoliday.date}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}
                      {' · '}
                      {nextHoliday.daysAway === 0 ? 'Today' : nextHoliday.daysAway === 1 ? 'Tomorrow' : `In ${nextHoliday.daysAway} days`}
                    </span>
                  </div>
                )}
                <div className="holiday-grid">
                  {ordered.map((h, i) => (
                    <div key={`${h.date}-${i}`} className={`holiday-chip ${h.upcoming ? 'upcoming' : 'past'}`}>
                      <div>
                        <b>{h.localName || h.name}</b>
                        <small>{new Date(`${h.date}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', weekday: 'short', timeZone: 'UTC' })}</small>
                      </div>
                      <span className={`verify-pill ${h.upcoming ? 'ok' : 'past-pill'}`}>
                        {h.upcoming ? (h.daysAway === 0 ? 'Today' : 'Upcoming') : 'Passed'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <Empty>Holiday calendar unavailable.</Empty>
            )}
          </section>
        );
      })()}

      <FileTable
        files={files}
        onSelect={onSelect}
        title="Cross-department visibility"
        resetKey={view}
        showDepartmentFilter
        departments={config.departments}
        stages={config.stages}
      />
    </>
  );
}
