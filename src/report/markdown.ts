import type { AuditResult } from '../core/types.js';
import { escapeMarkdown as m } from './escape.js';
import { CATEGORY_LABEL, problems, scoreLabel } from './summary.js';

/** Markdown summary, suitable for $GITHUB_STEP_SUMMARY or PR comments. */
export function renderMarkdown(result: AuditResult): string {
  const out: string[] = [`## OpenSite Audit — ${m(result.page?.finalUrl ?? result.url)}`, ''];
  if (result.fatalError) return [...out, `**Audit failed:** ${m(result.fatalError)}`].join('\n');
  out.push('| Category | Score | Failed | Warnings | Lighthouse |', '|---|---:|---:|---:|---:|');
  out.push(`| **Overall** | **${result.overallScore ?? '—'}** (${scoreLabel(result.overallScore)}) | | | |`);
  for (const s of result.scores) {
    out.push(`| ${CATEGORY_LABEL[s.category]} | ${s.score ?? '—'} | ${s.counts.fail} | ${s.counts.warn} | ${s.lighthouseScore ?? '—'} |`);
  }
  const issues = problems(result);
  out.push('', `### Issues (${issues.length})`, '');
  if (issues.length === 0) out.push('No failed checks or warnings.');
  for (const f of issues.slice(0, 50)) out.push(`- **${f.severity}** ${f.status === 'warn' ? '(warning) ' : ''}${m(f.title)} — ${m(f.message)} \`${f.id}\``);
  if (issues.length > 50) out.push(`- …and ${issues.length - 50} more (see the HTML or JSON report)`);
  return out.join('\n');
}
