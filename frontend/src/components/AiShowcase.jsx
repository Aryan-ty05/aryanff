import React, { useEffect, useId, useState } from 'react';
import { Sparkles, FileCheck, RefreshCw, MessageSquare, Send } from 'lucide-react';
import { api } from '../api';
import { AiScanBar, Badge, ThinkingDots } from './UI';

const QUICK_PROMPTS = [
  'Why is this file delayed?',
  'Who is the applicant?',
  'Summarize the movement history',
  'What do the uploaded documents say?',
  'Draft a citizen-safe update',
];

export default function AiShowcase({ file }) {
  const [brief, setBrief] = useState(null);
  const [briefStale, setBriefStale] = useState(false);
  const [tab, setTab] = useState('summary');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [qa, setQa] = useState([]);
  const inputId = useId();

  const fingerprint = JSON.stringify([
    file.id,
    file.stage,
    file.status,
    file.remarks?.length,
    file.actions?.length,
    file.documents?.length,
    file.submission?.updates?.length,
  ]);

  // Only reset Q&A chat when switching to a different file; preserve Q&A on remark/action updates
  useEffect(() => {
    setBrief(null);
    setBriefStale(false);
    setQa([]);
    setQuestion('');
    setError('');
  }, [file.id]);

  useEffect(() => {
    if (brief) setBriefStale(true);
  }, [fingerprint]);

  async function generateBrief() {
    setBusy(true);
    setError('');
    try {
      const data = await api(`/files/${file.id}/ai-brief`, { method: 'POST' });
      setBrief(data);
      setBriefStale(false);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function askCopilot(promptText) {
    const q = (promptText ?? question).trim();
    if (q.length < 3) return;
    setAsking(true);
    setError('');
    try {
      const res = await api(`/files/${file.id}/ai-ask`, { method: 'POST', body: { question: q } });
      setQa(prev => [...prev, { q, a: res.answer, model: res.model }]);
      if (!promptText) setQuestion('');
    } catch (e) {
      setError(e.message);
    } finally {
      setAsking(false);
    }
  }

  return (
    <section className={`ai-showcase${busy || asking ? ' is-busy' : ''}`}>
      <div className="ai-showcase-heading">
        <h3><Sparkles size={20} /> AI Case Copilot</h3>
      </div>
      <p>Synthesize uploaded attachments, remarks, SLA metrics, and ask case-specific questions.</p>

      <div className="button-row">
        <button className="primary" onClick={generateBrief} disabled={busy}>
          {busy ? <RefreshCw size={16} className="spin" /> : brief ? <RefreshCw size={16} /> : <Sparkles size={16} />}
          {busy ? 'Analyzing case…' : brief ? 'Refresh brief' : 'Generate case brief'}
        </button>
        <button onClick={() => setTab('ask')} type="button">
          <MessageSquare size={16} /> Ask copilot
        </button>
      </div>

      {busy && <AiScanBar label="Synthesizing case intelligence…" />}

      {briefStale && (
        <p className="ai-disclosure">Case record updated since this brief was generated — click Refresh brief to update.</p>
      )}
      {error && <div className="error" role="alert">{error}</div>}
      {brief?.fallback_notice && <p className="ai-disclosure">{brief.fallback_notice}</p>}

      {(brief || tab === 'ask') && (
        <>
          <div className="ai-tabs" role="group" aria-label="AI copilot sections">
            {brief && (
              <button aria-pressed={tab === 'summary'} onClick={() => setTab('summary')}>
                Case summary
              </button>
            )}
            {brief && (
              <button aria-pressed={tab === 'documents'} onClick={() => setTab('documents')}>
                Document checks
              </button>
            )}
            <button aria-pressed={tab === 'ask'} onClick={() => setTab('ask')}>
              Ask copilot
            </button>
          </div>

          {tab === 'summary' && brief && (
            <div className="tab-panel-enter" key="summary">
              <h4>{brief.kind} summary</h4>
              <p className="preserve-lines">{brief.summary}</p>
              <p>{brief.context}</p>
              {brief.public_messages?.length > 0 && (
                <>
                  <h4>Recent citizen correspondence</h4>
                  <ul>
                    {brief.public_messages.map(m => (
                      <li key={m.id}><b>{m.author_kind}:</b> {m.text}</li>
                    ))}
                  </ul>
                </>
              )}
              <h4>Citizen-safe update draft</h4>
              <p className="ai-evidence preserve-lines">{brief.draft_citizen_update}</p>
            </div>
          )}

          {tab === 'documents' && brief && (
            <div className="tab-panel-enter" key="documents">
              <h4><FileCheck size={17} /> Document &amp; verification checklist</h4>
              <p>Cross-checked against uploaded attachments and staff remarks. Verify before requesting items.</p>
              {brief.missing_clue && (
                <div className="ai-evidence">
                  <b>Flagged in staff remarks</b>
                  <p>{brief.missing_clue}</p>
                </div>
              )}
              <ul className="document-checks">
                {brief.documents.map((d, i) => (
                  <li key={i} style={{ '--row-i': i }}>
                    <div>
                      <b>{d.item}</b>
                      {d.reason && <small>{d.reason}</small>}
                    </div>
                    <Badge value={d.status} />
                  </li>
                ))}
              </ul>
            </div>
          )}

          {tab === 'ask' && (
            <div className="ai-chat tab-panel-enter" key="ask">
              <div className="prompt-chips">
                {QUICK_PROMPTS.map(p => (
                  <button key={p} type="button" className="chip" disabled={asking} onClick={() => askCopilot(p)}>
                    {p}
                  </button>
                ))}
              </div>
              {(qa.length > 0 || asking) && (
                <div className="qa-thread">
                  {qa.map((item, i) => (
                    <div key={i} className="qa-pair">
                      <div className="qa-q">{item.q}</div>
                      <div className="qa-a preserve-lines">
                        {item.a}
                        <small>{item.model}</small>
                      </div>
                    </div>
                  ))}
                  {asking && (
                    <div className="qa-a qa-thinking">
                      <ThinkingDots label="Reviewing case records…" />
                    </div>
                  )}
                </div>
              )}
              <form
                className="qa-form"
                onSubmit={e => {
                  e.preventDefault();
                  askCopilot();
                }}
              >
                <label className="sr-only" htmlFor={inputId}>Ask AI copilot about this file</label>
                <input
                  id={inputId}
                  value={question}
                  onChange={e => setQuestion(e.target.value)}
                  placeholder="Ask about applicant, dwell time, movements, attachments, or next action…"
                  minLength={3}
                  maxLength={600}
                  disabled={asking}
                />
                <button className="primary" aria-label="Send question" disabled={asking || question.trim().length < 3}>
                  {asking ? <RefreshCw size={15} className="spin" /> : <Send size={15} />}
                </button>
              </form>
            </div>
          )}

          <small>Advisory analysis grounded in case records and uploaded files. Authorised officials retain final authority.</small>
        </>
      )}
    </section>
  );
}
