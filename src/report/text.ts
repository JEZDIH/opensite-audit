import type { AuditResult } from '../core/types.js';
import { CATEGORY_LABEL, LIGHTHOUSE_LABEL, countBySeverity, problems, scoreLabel } from './summary.js';

const ANSI = { reset: '\x1b[0m', bold: '\x1b[1m', dim: '\x1b[2m', red: '\x1b[31m', green: '\x1b[32m', yellow: '\x1b[33m', blue: '\x1b[34m', magenta: '\x1b[35m' };

/** Strips terminal control characters from untrusted values before printing. */
function clean(value: string): string {
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '');
}

export function renderText(result: AuditResult, options: { color: boolean; verbose?: boolean }): string {
  const c = (code: keyof typeof ANSI, text: string) => (options.color ? `${ANSI[code]}${text}${ANSI.reset}` : text);
  const scoreColor = (s: number | null) => (s === null ? 'dim' : s >= 90 ? 'green' : s >= 50 ? 'yellow' : 'red') as keyof typeof ANSI;
  const lines: string[] = [];
  lines.push(c('bold', `OpenSite Audit — ${clean(result.page?.finalUrl ?? result.url)}`));
  if (result.fatalError) {
    lines.push(c('red', `✖ ${clean(result.fatalError)}`));
    return lines.join('\n');
  }
  lines.push('');
  const overall = result.overallScore;
  lines.push(`  ${'Overall'.padEnd(15)} ${c(scoreColor(overall), String(overall ?? '—').padStart(3))}  ${c('dim', scoreLabel(overall))}`);
  for (const s of result.scores) {
    const lh = s.lighthouseScore !== null ? c('dim', `  (${LIGHTHOUSE_LABEL[s.category]} ${s.lighthouseScore})`) : '';
    lines.push(`  ${CATEGORY_LABEL[s.category]!.padEnd(15)} ${c(scoreColor(s.score), String(s.score ?? '—').padStart(3))}  ${c('dim', `${s.counts.fail} failed · ${s.counts.warn} warn · ${s.counts.pass} passed · ${s.counts.skipped + s.counts.error} not performed`)}${lh}`);
  }
  if (result.vitals) {
    const v = result.vitals;
    lines.push('', c('bold', 'Core Web Vitals (lab)'), `  LCP ${v.lcpMs ?? '—'} ms · CLS ${v.cls ?? '—'} · TBT ${v.tbtMs ?? '—'} ms · FCP ${v.fcpMs ?? '—'} ms`);
  }
  const issues = problems(result);
  const sev = countBySeverity(result.findings);
  lines.push('', c('bold', `Issues (${issues.length}): ${sev.critical} critical · ${sev.high} high · ${sev.medium} medium · ${sev.low} low`));
  const sevColor: Record<string, keyof typeof ANSI> = { critical: 'magenta', high: 'red', medium: 'yellow', low: 'blue', info: 'dim' };
  for (const f of issues) {
    lines.push(`  ${c(sevColor[f.severity]!, f.severity.toUpperCase().padEnd(8))} ${f.status === 'warn' ? c('dim', 'warn ') : 'fail '} ${clean(f.title)} ${c('dim', `[${f.id}]`)}`);
    lines.push(`           ${clean(f.message)}`);
    if (options.verbose) {
      if (f.recommendation) lines.push(c('dim', `           Fix: ${clean(f.recommendation)}`));
      for (const ev of f.evidence.slice(0, 5)) lines.push(c('dim', `           ${clean(ev.label)}: ${clean(ev.value)}`));
    }
  }
  if (result.notes.length) {
    lines.push('', c('bold', 'Notes'));
    for (const n of result.notes) lines.push(`  • ${clean(n)}`);
  }
  lines.push('', c('dim', `Completed in ${(result.durationMs / 1000).toFixed(1)} s · audit id ${result.id}`));
  return lines.join('\n');
}
