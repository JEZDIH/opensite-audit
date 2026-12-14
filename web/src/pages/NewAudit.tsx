import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { api, ApiError } from '../api';
import type { AuditSummary, Category, ServerConfig } from '../api';
import { CATEGORY_BLURB, CATEGORY_LABEL, relativeTime, scoreTone } from '../format';
import { linkHandler, navigate } from '../router';
import { Alert, CATEGORY_ICON, InfoIcon } from '../components/Icons';

const ALL: Category[] = ['security', 'performance', 'seo', 'accessibility'];

export function NewAudit({ config }: { config: ServerConfig | null }) {
  const [url, setUrl] = useState('');
  const [categories, setCategories] = useState<Category[]>(ALL);
  const [maxLinks, setMaxLinks] = useState(50);
  const [formFactor, setFormFactor] = useState<'mobile' | 'desktop'>('mobile');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recent, setRecent] = useState<AuditSummary[] | null>(null);

  useEffect(() => {
    api.list({ limit: 5 }).then((r) => setRecent(r.items)).catch(() => setRecent([]));
  }, []);

  const toggle = (c: Category) => setCategories((prev) => (prev.includes(c) ? prev.filter((x) => x !== c) : [...prev, c]));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (!url.trim()) return setError('Enter a URL to audit.');
    if (categories.length === 0) return setError('Select at least one category.');
    setSubmitting(true);
    try {
      const job = await api.create({ url: url.trim(), categories, options: { maxLinks, formFactor } });
      navigate(`/audits/${job.id}`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not start the audit.');
      setSubmitting(false);
    }
  };

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Audit a website</h1>
          <p>Runs passive, non-intrusive checks against one page and explains how to fix what it finds.</p>
        </div>
      </div>

      <form className="panel panel-pad stack" onSubmit={submit} noValidate aria-describedby={error ? 'audit-error' : undefined}>
        <div className="field">
          <label htmlFor="audit-url">Page URL</label>
          <div className="row" style={{ flexWrap: 'nowrap' }}>
            <input
              id="audit-url"
              className="input input-lg"
              style={{ flex: 1 }}
              type="url"
              inputMode="url"
              autoComplete="url"
              placeholder="https://example.com"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              aria-invalid={Boolean(error) || undefined}
              autoFocus
            />
            <button className="btn btn-primary btn-lg" type="submit" disabled={submitting}>
              {submitting ? 'Starting…' : 'Run audit'}
            </button>
          </div>
        </div>

        <fieldset className="chips">
          <legend className="field" style={{ marginBottom: 8, fontSize: 13, fontWeight: 560 }}>
            Categories
          </legend>
          {ALL.map((c) => {
            const Icon = CATEGORY_ICON[c];
            return (
              <label key={c} className="chip">
                <input type="checkbox" checked={categories.includes(c)} onChange={() => toggle(c)} />
                <span>
                  <Icon /> {CATEGORY_LABEL[c]}
                </span>
              </label>
            );
          })}
        </fieldset>

        <details>
          <summary className="subtle" style={{ cursor: 'pointer' }}>
            Advanced options
          </summary>
          <div className="row" style={{ marginTop: 12, gap: 16, alignItems: 'flex-start' }}>
            <label className="field">
              Links to check
              <input className="input" type="number" min={0} max={200} value={maxLinks} onChange={(e) => setMaxLinks(Math.max(0, Math.min(200, Number(e.target.value))))} style={{ width: 120 }} />
              <span className="hint">0 disables broken-link checks</span>
            </label>
            <label className="field">
              Lighthouse device
              <select className="select" value={formFactor} onChange={(e) => setFormFactor(e.target.value as 'mobile' | 'desktop')} disabled={!config?.lighthouse}>
                <option value="mobile">Mobile</option>
                <option value="desktop">Desktop</option>
              </select>
              <span className="hint">{config?.lighthouse ? 'Emulated device for Lighthouse' : 'Lighthouse is disabled on this server'}</span>
            </label>
          </div>
        </details>

        {error && (
          <div className="callout error" id="audit-error" role="alert">
            <Alert /> <span>{error}</span>
          </div>
        )}
        {config && !config.lighthouse && (
          <div className="callout info">
            <InfoIcon />
            <span>
              Lighthouse is disabled on this server, so Core Web Vitals and rendered colour-contrast checks will show as <em>Not performed</em>. Static checks still run. Enable it with{' '}
              <code>OSA_ENABLE_LIGHTHOUSE=true</code> or use the CLI.
            </span>
          </div>
        )}
      </form>

      <section className="panel" aria-labelledby="recent-h">
        <div className="panel-head">
          <h2 id="recent-h">Recent audits</h2>
          <a className="btn btn-ghost" href="/history" onClick={linkHandler('/history')}>
            View all
          </a>
        </div>
        {recent === null ? (
          <div className="panel-pad">
            <div className="skeleton" style={{ height: 18, width: '60%' }} />
          </div>
        ) : recent.length === 0 ? (
          <p className="panel-pad muted">No audits yet. Results you run here are saved to history on the server.</p>
        ) : (
          <div className="table-wrap">
            <table className="data">
              <tbody>
                {recent.map((a) => (
                  <tr key={a.id}>
                    <td className="url-cell">
                      <a href={`/audits/${a.id}`} onClick={linkHandler(`/audits/${a.id}`)}>
                        {a.url}
                      </a>
                    </td>
                    <td className="subtle hide-sm">{relativeTime(a.finishedAt)}</td>
                    <td className="num">
                      <span className={`score-pill ${scoreTone(a.overallScore)}`}>{a.overallScore ?? '—'}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="stack" aria-labelledby="what-h" style={{ gap: 12 }}>
        <h2 id="what-h">What gets checked</h2>
        <div className="vitals" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))' }}>
          {ALL.map((c) => {
            const Icon = CATEGORY_ICON[c];
            return (
              <div key={c} className="vital">
                <div className="row" style={{ fontWeight: 600 }}>
                  <Icon width={16} height={16} /> {CATEGORY_LABEL[c]}
                </div>
                <p className="subtle" style={{ marginTop: 6 }}>
                  {CATEGORY_BLURB[c]}
                </p>
              </div>
            );
          })}
        </div>
        <p className="subtle">
          Every result comes from a check that actually ran. Checks that could not run are shown as <strong>Not performed</strong> or <strong>Not completed</strong> and never affect scores.{' '}
          <a href="/rules" onClick={linkHandler('/rules')}>
            Browse all rules
          </a>
          .
        </p>
      </section>
    </div>
  );
}
