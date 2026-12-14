import { useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError, downloadReport } from '../api';
import type { AuditJob, Category, CheckStatus, Finding, ServerConfig, Severity } from '../api';
import { CATEGORY_LABEL, formatDate, SEVERITY_LABEL, STATUS_LABEL, scoreWord } from '../format';
import { linkHandler, navigate } from '../router';
import { FindingItem } from '../components/FindingItem';
import { Alert, Check, Clock, Download, InfoIcon, Refresh, SearchIcon, Trash } from '../components/Icons';
import { ScoreRing } from '../components/ScoreRing';
import { EmptyState, ErrorState, Loading } from '../components/States';

const SEV_ORDER: Severity[] = ['critical', 'high', 'medium', 'low', 'info'];
const PHASES = [
  { id: 'queued', label: 'Waiting in queue' },
  { id: 'fetch', label: 'Fetching the page' },
  { id: 'lighthouse', label: 'Running Lighthouse in headless Chrome' },
  { id: 'checks', label: 'Running security, performance, SEO and accessibility checks' },
];

type View = 'issues' | 'all' | CheckStatus;

export function AuditView({ id, config }: { id: string; config: ServerConfig | null }) {
  const [job, setJob] = useState<AuditJob | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [category, setCategory] = useState<Category | 'all'>('all');
  const [view, setView] = useState<View>('issues');
  const [severity, setSeverity] = useState<Severity | 'all'>('all');
  const [query, setQuery] = useState('');
  const [toast, setToast] = useState<string | null>(null);
  const findingsRef = useRef<HTMLElement>(null);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const next = await api.get(id);
        if (cancelled) return;
        setJob(next);
        setError(null);
        if (next.status === 'queued' || next.status === 'running') timer = setTimeout(load, 1500);
      } catch (e) {
        if (!cancelled) setError(e instanceof ApiError ? e : new ApiError('Could not load the audit.', 0, 'error'));
      }
    };
    void load();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [id]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3000);
    return () => clearTimeout(t);
  }, [toast]);

  const result = job?.result ?? null;

  const filtered = useMemo(() => {
    if (!result) return [];
    const q = query.trim().toLowerCase();
    return result.findings
      .filter((f) => category === 'all' || f.category === category)
      .filter((f) => (view === 'issues' ? f.status === 'fail' || f.status === 'warn' : view === 'all' ? true : f.status === view))
      .filter((f) => severity === 'all' || ((f.status === 'fail' || f.status === 'warn') && f.severity === severity))
      .filter((f) => !q || [f.title, f.message, f.ruleId, f.description, ...f.evidence.map((e) => e.value)].some((s) => s.toLowerCase().includes(q)))
      .sort((a, b) => {
        const rank = (f: Finding) => (f.status === 'fail' ? 0 : f.status === 'warn' ? 1 : 2);
        return rank(a) - rank(b) || SEV_ORDER.indexOf(a.severity) - SEV_ORDER.indexOf(b.severity);
      });
  }, [result, category, view, severity, query]);

  if (error) {
    return (
      <ErrorState
        title={error.status === 404 ? 'Audit not found' : 'Could not load audit'}
        message={error.status === 404 ? 'It may have been deleted or pruned from history.' : error.message}
        action={
          <a className="btn" href="/" onClick={linkHandler('/')}>
            Start a new audit
          </a>
        }
      />
    );
  }
  if (!job) return <Loading label="Loading audit…" />;

  if (job.status === 'queued' || job.status === 'running') {
    const current = job.status === 'queued' ? 'queued' : (job.phase ?? 'fetch');
    const currentIndex = PHASES.findIndex((p) => p.id === current);
    return (
      <div className="stack">
        <div className="page-head">
          <div>
            <h1>Auditing…</h1>
            <p className="mono" style={{ overflowWrap: 'anywhere' }}>
              {job.url}
            </p>
          </div>
        </div>
        <div className="panel panel-pad" role="status" aria-live="polite">
          <ol className="steps">
            {PHASES.filter((p) => p.id !== 'lighthouse' || config?.lighthouse).map((p) => {
              const index = PHASES.indexOf(p);
              const state = index < currentIndex ? 'done' : index === currentIndex ? 'active' : 'todo';
              return (
                <li key={p.id} data-state={state}>
                  {state === 'done' ? <Check /> : state === 'active' ? <div className="spinner" aria-hidden="true" /> : <Clock />}
                  {p.label}
                  {state === 'active' && <span className="visually-hidden"> (in progress)</span>}
                </li>
              );
            })}
          </ol>
          <p className="subtle" style={{ marginTop: 16 }}>
            Most audits finish in 5–60 seconds. You can leave this page; the result is saved to history.
          </p>
        </div>
      </div>
    );
  }

  const rerun = async () => {
    try {
      const next = await api.create({ url: job.url, ...(result ? { categories: result.categories } : {}) });
      navigate(`/audits/${next.id}`);
    } catch (e) {
      setToast(e instanceof ApiError ? e.message : 'Could not start the audit.');
    }
  };
  const remove = async () => {
    if (!window.confirm('Delete this audit from history? This cannot be undone.')) return;
    try {
      await api.remove(id);
      navigate('/history');
    } catch (e) {
      setToast(e instanceof ApiError ? e.message : 'Delete failed.');
    }
  };
  const download = (format: 'html' | 'json') => downloadReport(id, format).catch((e: Error) => setToast(e.message));

  const actions = (
    <div className="row">
      <button className="btn" type="button" onClick={rerun}>
        <Refresh /> Re-run
      </button>
      {result && (
        <>
          <button className="btn" type="button" onClick={() => download('html')}>
            <Download /> HTML
          </button>
          <button className="btn" type="button" onClick={() => download('json')}>
            <Download /> JSON
          </button>
        </>
      )}
      <button className="btn btn-ghost btn-danger icon-btn" type="button" onClick={remove} aria-label="Delete audit" title="Delete audit">
        <Trash />
      </button>
    </div>
  );

  if (!result || result.fatalError) {
    return (
      <div className="stack">
        <div className="page-head">
          <div>
            <h1>Audit failed</h1>
            <p className="mono">{job.url}</p>
          </div>
          {actions}
        </div>
        <ErrorState title="The site could not be audited" message={job.error ?? result?.fatalError ?? 'Unknown error'} />
        {toast && <div className="toast" role="status">{toast}</div>}
      </div>
    );
  }

  const counts = (status: View) =>
    result.findings.filter((f) => (category === 'all' || f.category === category) && (status === 'issues' ? f.status === 'fail' || f.status === 'warn' : status === 'all' || f.status === status)).length;
  const focusCategory = (c: Category) => {
    setCategory(c);
    findingsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className="stack">
      <div className="page-head">
        <div style={{ minWidth: 0 }}>
          <h1 style={{ overflowWrap: 'anywhere' }}>{result.page?.title ?? result.url}</h1>
          <p className="mono" style={{ overflowWrap: 'anywhere' }}>
            {result.page?.finalUrl ?? result.url}
          </p>
          <p className="subtle">
            {formatDate(result.finishedAt)} · HTTP {result.page?.statusCode} · {(result.durationMs / 1000).toFixed(1)} s
            {result.page && result.page.redirectChain.length > 0 && ` · ${result.page.redirectChain.length} redirect(s)`}
          </p>
        </div>
        {actions}
      </div>

      <section aria-label="Scores">
        <div className="scores">
          <div className="score-cell overall">
            <ScoreRing score={result.overallScore} size={76} label="Overall score" />
            <div className="meta">
              <span className="name">Overall</span>
              <span className="muted">{scoreWord(result.overallScore)}</span>
              <span className="detail">Average of category scores</span>
            </div>
          </div>
          {result.scores.map((s) => (
            <button key={s.category} type="button" className="score-cell" onClick={() => focusCategory(s.category)}>
              <ScoreRing score={s.score} label={`${CATEGORY_LABEL[s.category]} score`} />
              <span className="meta">
                <span className="name">
                  {CATEGORY_LABEL[s.category]}
                  <span className="visually-hidden"> findings</span>
                </span>
                <span className="detail">
                  {s.counts.fail} failed · {s.counts.warn} warnings · {s.counts.pass} passed
                </span>
                {s.lighthouseScore !== null && (
                  <span className="detail">
                    {s.category === 'security' ? 'Lighthouse best practices' : 'Lighthouse'}: {s.lighthouseScore}
                  </span>
                )}
              </span>
            </button>
          ))}
        </div>
        <p className="subtle" style={{ marginTop: 8 }}>
          Score = weighted share of passed checks (higher-severity checks weigh more; a critical failure caps the category at 49). Lighthouse scores are shown separately and never blended.
        </p>
      </section>

      {result.vitals && <Vitals vitals={result.vitals} />}

      {result.notes.length > 0 && (
        <div className="callout info">
          <InfoIcon />
          <ul style={{ margin: 0, paddingLeft: 16 }}>
            {result.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </div>
      )}

      <section className="panel" ref={findingsRef} aria-labelledby="findings-h" style={{ scrollMarginTop: 72 }}>
        <div className="panel-head">
          <h2 id="findings-h">Findings</h2>
          <span className="subtle">
            {filtered.length} shown of {result.findings.length} checks
          </span>
        </div>
        <div className="tabs" role="group" aria-label="Filter by category" style={{ padding: '0 12px' }}>
          {(['all', ...result.categories] as const).map((c) => (
            <button key={c} type="button" className="tab" aria-pressed={category === c} onClick={() => setCategory(c)}>
              {c === 'all' ? 'All categories' : CATEGORY_LABEL[c]}
            </button>
          ))}
        </div>
        <div className="toolbar">
          <div className="search">
            <SearchIcon />
            <label className="visually-hidden" htmlFor="finding-search">
              Search findings
            </label>
            <input id="finding-search" className="input" type="search" placeholder="Search titles, messages, evidence…" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          <label className="visually-hidden" htmlFor="status-filter">
            Status
          </label>
          <select id="status-filter" className="select" value={view} onChange={(e) => setView(e.target.value as View)}>
            <option value="issues">Issues ({counts('issues')})</option>
            <option value="all">All checks ({counts('all')})</option>
            {(['fail', 'warn', 'pass', 'info', 'skipped', 'error'] as const).map((s) => (
              <option key={s} value={s}>
                {STATUS_LABEL[s]} ({counts(s)})
              </option>
            ))}
          </select>
          <label className="visually-hidden" htmlFor="severity-filter">
            Severity
          </label>
          <select id="severity-filter" className="select" value={severity} onChange={(e) => setSeverity(e.target.value as Severity | 'all')}>
            <option value="all">Any severity</option>
            {SEV_ORDER.filter((s) => s !== 'info').map((s) => (
              <option key={s} value={s}>
                {SEVERITY_LABEL[s]}
              </option>
            ))}
          </select>
        </div>
        {filtered.length === 0 ? (
          <EmptyState title={view === 'issues' && !query && severity === 'all' ? 'No issues found' : 'No matching findings'}>
            {view === 'issues' && !query && severity === 'all' ? 'Every check in this view passed or had no verdict.' : 'Try a different search or filter.'}
          </EmptyState>
        ) : (
          <ul className="findings">
            {filtered.map((f) => (
              <FindingItem key={f.id} finding={f} auditId={id} aiEnabled={Boolean(config?.ai.enabled)} />
            ))}
          </ul>
        )}
      </section>
      {toast && (
        <div className="toast" role="status">
          <Alert width={14} height={14} /> {toast}
        </div>
      )}
    </div>
  );
}

const VITAL_DEFS = [
  { key: 'lcpMs', label: 'Largest Contentful Paint', unit: 'ms', good: 2500, poor: 4000 },
  { key: 'cls', label: 'Cumulative Layout Shift', unit: '', good: 0.1, poor: 0.25 },
  { key: 'tbtMs', label: 'Total Blocking Time', unit: 'ms', good: 200, poor: 600 },
  { key: 'fcpMs', label: 'First Contentful Paint', unit: 'ms', good: 1800, poor: 3000 },
] as const;

function Vitals({ vitals }: { vitals: NonNullable<NonNullable<AuditJob['result']>['vitals']> }) {
  return (
    <section aria-labelledby="vitals-h" className="stack" style={{ gap: 12 }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h2 id="vitals-h">Core Web Vitals</h2>
        <span className="subtle">Lab data from one Lighthouse run — not real-user field data</span>
      </div>
      <div className="vitals">
        {VITAL_DEFS.map((d) => {
          const value = vitals[d.key];
          const tone = value === null ? 'na' : value <= d.good ? 'good' : value <= d.poor ? 'mid' : 'poor';
          const pct = value === null ? 0 : Math.min(100, (value / (d.poor * 1.5)) * 100);
          return (
            <div key={d.key} className="vital">
              <div className="k">{d.label}</div>
              <div className={`v ${tone}-text`}>
                {value === null ? '—' : d.unit ? `${Math.round(value).toLocaleString()} ${d.unit}` : value}
              </div>
              <div className="bar" aria-hidden="true">
                <i style={{ width: `${pct}%`, background: `var(--${tone === 'na' ? 'text-3' : tone})` }} />
              </div>
              <div className="k" style={{ marginTop: 4 }}>
                Good ≤ {d.good}
                {d.unit && ` ${d.unit}`} · {tone === 'good' ? 'Good' : tone === 'mid' ? 'Needs improvement' : tone === 'poor' ? 'Poor' : 'Not measured'}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
