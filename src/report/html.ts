import type { AuditResult, Finding } from '../core/types.js';
import { escapeHtml as e, safeHref } from './escape.js';
import { CATEGORY_LABEL, LIGHTHOUSE_LABEL, STATUS_LABEL, countBySeverity, problems, scoreLabel } from './summary.js';

const STYLES = `
:root{--bg:#f7f7f5;--surface:#fff;--text:#17181a;--muted:#5d6168;--border:#e2e2de;--accent:#2f5bd3;
--critical:#b42318;--high:#a8380a;--medium:#845800;--low:#3d63b8;--info:#5d6168;--pass:#166b2e;--warn:#845800;--fail:#b42318;
font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color-scheme:light dark}
@media (prefers-color-scheme:dark){:root{--bg:#111214;--surface:#1a1b1e;--text:#ececed;--muted:#a0a3a9;--border:#2c2e33;--accent:#7a9cff;
--critical:#ff7b72;--high:#ffa16c;--medium:#e3b341;--low:#8fb0ff;--info:#a0a3a9;--pass:#56d364;--warn:#e3b341;--fail:#ff7b72}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);line-height:1.5;font-size:15px}
main{max-width:1040px;margin:0 auto;padding:32px 20px 64px}h1{font-size:22px;margin:0 0 4px}h2{font-size:17px;margin:32px 0 12px}
.meta{color:var(--muted);font-size:13px;word-break:break-all}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin-top:20px}
.card{background:var(--surface);border:1px solid var(--border);border-radius:10px;padding:14px 16px}
.score{font-size:30px;font-weight:650;font-variant-numeric:tabular-nums}.label{color:var(--muted);font-size:13px}
.good{color:var(--pass)}.mid{color:var(--warn)}.poor{color:var(--fail)}.na{color:var(--muted)}
details{background:var(--surface);border:1px solid var(--border);border-radius:8px;margin:8px 0}
summary{cursor:pointer;padding:10px 14px;display:flex;gap:10px;align-items:baseline;flex-wrap:wrap}
summary .t{font-weight:600}.body{padding:0 14px 14px;border-top:1px solid var(--border)}
.badge{display:inline-block;font-size:11px;font-weight:650;text-transform:uppercase;letter-spacing:.04em;padding:2px 7px;border-radius:999px;border:1px solid currentColor}
.sev-critical{color:var(--critical)}.sev-high{color:var(--high)}.sev-medium{color:var(--medium)}.sev-low{color:var(--low)}.sev-info{color:var(--info)}
.st-pass{color:var(--pass)}.st-warn{color:var(--warn)}.st-fail{color:var(--fail)}.st-info,.st-skipped,.st-error{color:var(--muted)}
table{border-collapse:collapse;width:100%;font-size:13px}td,th{text-align:left;padding:6px 8px;border-bottom:1px solid var(--border);vertical-align:top}
code{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:12.5px;word-break:break-all}
a{color:var(--accent)}.notes{color:var(--muted);font-size:13px}.fix{background:color-mix(in srgb,var(--accent) 8%,transparent);border-radius:6px;padding:8px 10px}
footer{margin-top:40px;color:var(--muted);font-size:12px}`;

function scoreClass(score: number | null): string {
  if (score === null) return 'na';
  return score >= 90 ? 'good' : score >= 50 ? 'mid' : 'poor';
}

function findingHtml(f: Finding): string {
  const evidence = f.evidence.length
    ? `<table><tbody>${f.evidence.map((x) => `<tr><th scope="row">${e(x.label)}</th><td><code>${e(x.value)}</code></td></tr>`).join('')}</tbody></table>`
    : '';
  const refs = f.references.length ? `<p>References: ${f.references.map((r) => `<a href="${e(safeHref(r))}" rel="noopener noreferrer">${e(r)}</a>`).join(', ')}</p>` : '';
  return `<details><summary><span class="badge st-${e(f.status)}">${e(STATUS_LABEL[f.status])}</span>${
    f.status === 'fail' || f.status === 'warn' ? `<span class="badge sev-${e(f.severity)}">${e(f.severity)}</span>` : ''
  }<span class="t">${e(f.title)}</span><span class="label">${e(f.message)}</span></summary><div class="body">
<p>${e(f.description)}</p>${f.recommendation ? `<p class="fix"><strong>How to fix:</strong> ${e(f.recommendation)}</p>` : ''}${evidence}
<p class="label">Rule <code>${e(f.ruleId)}</code> · source: ${e(f.source)}${f.wcag ? ` · WCAG ${e(f.wcag)}` : ''}</p>${refs}</div></details>`;
}

/** Renders a standalone HTML report. All values from the audited site are HTML-escaped. */
export function renderHtmlReport(result: AuditResult): string {
  const top = problems(result);
  const sev = countBySeverity(result.findings);
  const cards = result.scores
    .map(
      (s) => `<div class="card"><div class="label">${e(CATEGORY_LABEL[s.category])}</div><div class="score ${scoreClass(s.score)}">${s.score ?? '—'}</div>
<div class="label">${e(scoreLabel(s.score))} · ${s.counts.fail} failed, ${s.counts.warn} warnings${s.lighthouseScore !== null ? ` · ${e(LIGHTHOUSE_LABEL[s.category])} ${s.lighthouseScore}` : ''}</div></div>`,
    )
    .join('');
  const vitals = result.vitals
    ? `<h2>Core Web Vitals (lab, Lighthouse)</h2><div class="grid">${[
        ['LCP', result.vitals.lcpMs !== null ? `${result.vitals.lcpMs} ms` : '—'],
        ['CLS', result.vitals.cls ?? '—'],
        ['TBT', result.vitals.tbtMs !== null ? `${result.vitals.tbtMs} ms` : '—'],
        ['FCP', result.vitals.fcpMs !== null ? `${result.vitals.fcpMs} ms` : '—'],
      ]
        .map(([k, v]) => `<div class="card"><div class="label">${e(k)}</div><div class="score">${e(v)}</div></div>`)
        .join('')}</div>`
    : '';
  const byCategory = result.categories
    .map((c) => {
      const items = result.findings.filter((f) => f.category === c);
      return `<h2>${e(CATEGORY_LABEL[c])} — all checks (${items.length})</h2>${items.map(findingHtml).join('')}`;
    })
    .join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<meta name="referrer" content="no-referrer"><title>OpenSite Audit — ${e(result.url)}</title><style>${STYLES}</style></head><body><main>
<h1>OpenSite Audit report</h1><div class="meta">${e(result.page?.finalUrl ?? result.url)} · ${e(new Date(result.finishedAt).toUTCString())} · ${(result.durationMs / 1000).toFixed(1)} s · v${e(result.toolVersion)}</div>
${result.fatalError ? `<div class="card poor" role="alert" style="margin-top:20px"><strong>Audit failed:</strong> ${e(result.fatalError)}</div>` : ''}
<div class="grid"><div class="card"><div class="label">Overall</div><div class="score ${scoreClass(result.overallScore)}">${result.overallScore ?? '—'}</div><div class="label">${e(scoreLabel(result.overallScore))}</div></div>${cards}</div>
${vitals}
${result.notes.length ? `<h2>Notes</h2><ul class="notes">${result.notes.map((n) => `<li>${e(n)}</li>`).join('')}</ul>` : ''}
<h2>Issues to fix (${top.length})</h2><p class="label">${(['critical', 'high', 'medium', 'low'] as const).map((s) => `${sev[s]} ${s}`).join(' · ')}</p>
${top.length ? top.map(findingHtml).join('') : '<p>No failed checks or warnings.</p>'}
${byCategory}
<footer>Scores are the weighted share of passed checks per category (see ARCHITECTURE.md). Checks marked "Not performed" or "Not completed" do not affect scores. Generated by OpenSite Audit — https://github.com/JEZDIH/opensite-audit</footer>
</main></body></html>`;
}
