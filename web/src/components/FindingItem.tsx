import { useId, useState } from 'react';
import { api, ApiError } from '../api';
import type { Finding } from '../api';
import { safeHref } from '../format';
import { SeverityBadge, StatusBadge } from './Badges';
import { Chevron, External, Sparkle } from './Icons';

interface Props {
  finding: Finding;
  auditId: string;
  aiEnabled: boolean;
  defaultOpen?: boolean;
}

export function FindingItem({ finding: f, auditId, aiEnabled, defaultOpen = false }: Props) {
  const [open, setOpen] = useState(defaultOpen);
  const [ai, setAi] = useState<{ state: 'idle' | 'loading' | 'done' | 'error'; text?: string }>({ state: 'idle' });
  const bodyId = useId();
  const isProblem = f.status === 'fail' || f.status === 'warn';

  const explain = async () => {
    setAi({ state: 'loading' });
    try {
      const res = await api.explain(auditId, f.id);
      setAi({ state: 'done', text: `${res.explanation}\n\n— ${res.model}` });
    } catch (error) {
      setAi({ state: 'error', text: error instanceof ApiError ? error.message : 'Explanation failed.' });
    }
  };

  return (
    <li className="finding">
      <button type="button" className="finding-head" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen(!open)}>
        <span className="sev-slot">{isProblem ? <SeverityBadge severity={f.severity} /> : <StatusBadge status={f.status} />}</span>
        <span className="main-slot" style={{ minWidth: 0 }}>
          <span className="title">{f.title}</span>
          <span className="msg" style={{ display: 'block' }}>
            {f.message}
          </span>
        </span>
        <span className="hide-sm">{isProblem ? <StatusBadge status={f.status} /> : <span className="tag">{f.ruleId}</span>}</span>
        <span className="chev-slot">
          <Chevron className="chev" />
        </span>
      </button>
      {open && (
        <div className="finding-body" id={bodyId}>
          <div>
            <h4>Why it matters</h4>
            <p>{f.description}</p>
          </div>
          {f.recommendation && (
            <div className="fix">
              <h4>How to fix</h4>
              <p>{f.recommendation}</p>
            </div>
          )}
          {f.evidence.length > 0 && (
            <div>
              <h4>Evidence</h4>
              <div className="table-wrap">
                <table className="evidence">
                  <tbody>
                    {f.evidence.map((e, i) => (
                      <tr key={i}>
                        <th scope="row">{e.label}</th>
                        <td>
                          <code>{e.value}</code>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          {f.references.length > 0 && (
            <div>
              <h4>References</h4>
              <div className="refs">
                {f.references.map((r) => {
                  const href = safeHref(r);
                  return href ? (
                    <a key={r} href={href} target="_blank" rel="noopener noreferrer">
                      {r} <External width={12} height={12} />
                    </a>
                  ) : (
                    <span key={r}>{r}</span>
                  );
                })}
              </div>
            </div>
          )}
          <div className="row subtle">
            <span className="tag">{f.id}</span>
            <span>· source: {f.source}</span>
            {f.wcag && <span>· WCAG {f.wcag}</span>}
          </div>
          {aiEnabled && isProblem && (
            <div>
              {ai.state === 'idle' && (
                <button type="button" className="btn" onClick={explain}>
                  <Sparkle /> Explain with AI
                </button>
              )}
              {ai.state === 'loading' && (
                <div className="row subtle" role="status">
                  <div className="spinner" aria-hidden="true" /> Asking the AI model…
                </div>
              )}
              {(ai.state === 'done' || ai.state === 'error') && (
                <div className={ai.state === 'error' ? 'callout error' : 'ai-box'} role={ai.state === 'error' ? 'alert' : undefined}>
                  {ai.text}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </li>
  );
}
