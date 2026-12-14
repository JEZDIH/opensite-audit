import { useEffect, useMemo, useState } from 'react';
import { api, ApiError } from '../api';
import type { RuleInfo } from '../api';
import { CATEGORY_LABEL, safeHref } from '../format';
import { SeverityBadge } from '../components/Badges';
import { SearchIcon } from '../components/Icons';
import { ErrorState, Loading } from '../components/States';

export function Rules() {
  const [rules, setRules] = useState<RuleInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  useEffect(() => {
    api
      .rules()
      .then((r) => setRules(r.rules))
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load rules.'));
  }, []);

  const grouped = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = (rules ?? []).filter((r) => !q || `${r.id} ${r.title} ${r.description}`.toLowerCase().includes(q));
    return (['security', 'performance', 'seo', 'accessibility'] as const).map((c) => ({ category: c, rules: list.filter((r) => r.category === c) }));
  }, [rules, query]);

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Rules</h1>
          <p>
            Every built-in check. Use a rule id in <code>opensite-audit.config.json</code> to disable it (<code>"off"</code>) or change its severity.
          </p>
        </div>
      </div>
      <div className="panel">
        <div className="toolbar">
          <div className="search">
            <SearchIcon />
            <label className="visually-hidden" htmlFor="rule-search">
              Search rules
            </label>
            <input id="rule-search" className="input" type="search" placeholder="Search rules…" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          {rules && <span className="subtle">{rules.length} rules</span>}
        </div>
        {error ? (
          <ErrorState message={error} />
        ) : !rules ? (
          <Loading label="Loading rules…" />
        ) : (
          grouped.map(
            (g) =>
              g.rules.length > 0 && (
                <section key={g.category} aria-labelledby={`rules-${g.category}`}>
                  <h2 id={`rules-${g.category}`} className="panel-head" style={{ fontSize: 15 }}>
                    {CATEGORY_LABEL[g.category]} <span className="subtle">{g.rules.length}</span>
                  </h2>
                  <div className="table-wrap">
                    <table className="data">
                      <thead>
                        <tr>
                          <th scope="col">Rule</th>
                          <th scope="col">What it checks</th>
                          <th scope="col">Failure severity</th>
                        </tr>
                      </thead>
                      <tbody>
                        {g.rules.map((r) => {
                          const ref = r.references[0] ? safeHref(r.references[0]) : undefined;
                          return (
                            <tr key={r.id}>
                              <td style={{ verticalAlign: 'top', minWidth: 220 }}>
                                <div style={{ fontWeight: 580 }}>{r.title}</div>
                                <code className="tag">{r.id}</code>
                              </td>
                              <td className="muted" style={{ verticalAlign: 'top' }}>
                                {r.description}
                                {r.wcag && <span className="subtle"> WCAG {r.wcag}.</span>}{' '}
                                {ref && (
                                  <a href={ref} target="_blank" rel="noopener noreferrer">
                                    Docs
                                  </a>
                                )}
                                {r.source === 'lighthouse' && <span className="subtle"> Requires Lighthouse.</span>}
                              </td>
                              <td style={{ verticalAlign: 'top' }}>
                                <SeverityBadge severity={r.severity} />
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </section>
              ),
          )
        )}
      </div>
    </div>
  );
}
