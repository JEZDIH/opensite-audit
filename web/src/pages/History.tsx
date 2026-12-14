import { useEffect, useState } from 'react';
import { api, ApiError } from '../api';
import type { AuditJob, AuditSummary } from '../api';
import { CATEGORY_LABEL, formatDate, scoreTone } from '../format';
import { linkHandler } from '../router';
import { SearchIcon } from '../components/Icons';
import { EmptyState, ErrorState, Loading } from '../components/States';

const PAGE = 25;

export function History() {
  const [data, setData] = useState<{ total: number; items: AuditSummary[]; active: Omit<AuditJob, 'result'>[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [offset, setOffset] = useState(0);
  const [filter, setFilter] = useState('');
  const [debounced, setDebounced] = useState('');

  useEffect(() => {
    const t = setTimeout(() => {
      setDebounced(filter.trim());
      setOffset(0);
    }, 250);
    return () => clearTimeout(t);
  }, [filter]);

  useEffect(() => {
    let cancelled = false;
    api
      .list({ limit: PAGE, offset, url: debounced || undefined })
      .then((d) => {
        if (cancelled) return;
        setData(d);
        setError(null);
      })
      .catch((e) => !cancelled && setError(e instanceof ApiError ? e.message : 'Could not load history.'));
    return () => {
      cancelled = true;
    };
  }, [offset, debounced]);

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>History</h1>
          <p>Audits saved on this server, newest first.</p>
        </div>
        <a className="btn btn-primary" href="/" onClick={linkHandler('/')}>
          New audit
        </a>
      </div>
      <div className="panel">
        <div className="toolbar">
          <div className="search">
            <SearchIcon />
            <label className="visually-hidden" htmlFor="history-filter">
              Filter by URL
            </label>
            <input id="history-filter" className="input" type="search" placeholder="Filter by URL…" value={filter} onChange={(e) => setFilter(e.target.value)} />
          </div>
        </div>
        {error ? (
          <ErrorState message={error} />
        ) : !data ? (
          <Loading label="Loading history…" />
        ) : data.items.length === 0 && data.active.length === 0 ? (
          <EmptyState
            title={debounced ? 'No matching audits' : 'No audits yet'}
            action={
              !debounced && (
                <a className="btn" href="/" onClick={linkHandler('/')}>
                  Run your first audit
                </a>
              )
            }
          >
            {debounced ? 'Try a different filter.' : 'Completed audits appear here.'}
          </EmptyState>
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th scope="col">URL</th>
                  <th scope="col" className="hide-sm">Finished</th>
                  <th scope="col" className="num">Overall</th>
                  {(['security', 'performance', 'seo', 'accessibility'] as const).map((c) => (
                    <th key={c} scope="col" className="num hide-sm">
                      {CATEGORY_LABEL[c]}
                    </th>
                  ))}
                  <th scope="col" className="num hide-sm">Failed</th>
                </tr>
              </thead>
              <tbody>
                {data.active.map((j) => (
                  <tr key={j.id}>
                    <td className="url-cell">
                      <a href={`/audits/${j.id}`} onClick={linkHandler(`/audits/${j.id}`)}>
                        {j.url}
                      </a>
                    </td>
                    <td colSpan={7} className="subtle">
                      {j.status === 'queued' ? 'Queued…' : 'Running…'}
                    </td>
                  </tr>
                ))}
                {data.items.map((a) => (
                  <tr key={a.id}>
                    <td className="url-cell">
                      <a href={`/audits/${a.id}`} onClick={linkHandler(`/audits/${a.id}`)} title={a.url}>
                        {a.url}
                      </a>
                      {a.error && <div className="subtle" style={{ color: 'var(--poor)' }}>Failed: {a.error}</div>}
                    </td>
                    <td className="subtle hide-sm" style={{ whiteSpace: 'nowrap' }}>
                      {formatDate(a.finishedAt)}
                    </td>
                    <td className="num">
                      <span className={`score-pill ${scoreTone(a.overallScore)}`}>{a.overallScore ?? '—'}</span>
                    </td>
                    {(['security', 'performance', 'seo', 'accessibility'] as const).map((c) => {
                      const s = a.scores.find((x) => x.category === c)?.score ?? null;
                      return (
                        <td key={c} className="num hide-sm">
                          {a.scores.some((x) => x.category === c) ? <span className={`score-pill ${scoreTone(s)}`}>{s ?? '—'}</span> : <span className="subtle">n/a</span>}
                        </td>
                      );
                    })}
                    <td className="num hide-sm">{a.failCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data && data.total > PAGE && (
          <div className="toolbar" style={{ borderBottom: 0, borderTop: '1px solid var(--border)', justifyContent: 'space-between' }}>
            <span className="subtle">
              {offset + 1}–{Math.min(offset + PAGE, data.total)} of {data.total}
            </span>
            <div className="row">
              <button className="btn" type="button" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>
                Previous
              </button>
              <button className="btn" type="button" disabled={offset + PAGE >= data.total} onClick={() => setOffset(offset + PAGE)}>
                Next
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
