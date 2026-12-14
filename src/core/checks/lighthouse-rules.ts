import { defineRule, ev, fail, pass, skip, warn } from '../rule.js';
import type { Outcome, Rule, RuleContext } from '../rule.js';
import type { LhAudit, LighthouseRun } from '../lighthouse.js';
import type { Category, Severity } from '../types.js';

function unavailable(ctx: RuleContext): Outcome {
  return skip(`Requires Lighthouse: ${ctx.lighthouseUnavailableReason ?? 'not run'}.`);
}

const VITALS = [
  { id: 'largest-contentful-paint', label: 'Largest Contentful Paint', good: 2500, poor: 4000, unit: 'ms' },
  { id: 'cumulative-layout-shift', label: 'Cumulative Layout Shift', good: 0.1, poor: 0.25, unit: '' },
  { id: 'total-blocking-time', label: 'Total Blocking Time (lab proxy for INP)', good: 200, poor: 600, unit: 'ms' },
] as const;

export const coreWebVitalsRule = defineRule({
  id: 'performance/core-web-vitals',
  category: 'performance',
  title: 'Core Web Vitals (lab)',
  description: 'Core Web Vitals measure loading (LCP), visual stability (CLS) and responsiveness (INP). These are lab measurements from one Lighthouse run with simulated throttling, not real-user (field) data.',
  severity: 'high',
  recommendation: 'Optimise the LCP element (preload, compress, serve early), reserve space for late content to avoid layout shift, and break up long JavaScript tasks.',
  references: ['https://web.dev/articles/vitals', 'https://web.dev/articles/lab-and-field-data-differences'],
  source: 'lighthouse',
  run(ctx) {
    if (!ctx.lighthouse) return unavailable(ctx);
    const outcomes: Outcome[] = [];
    for (const vital of VITALS) {
      const audit = ctx.lighthouse.audits[vital.id];
      const value = audit?.numericValue;
      if (value === undefined) {
        outcomes.push({ status: 'error', message: `${vital.label} was not measured.`, title: vital.label, key: vital.id });
        continue;
      }
      const display = vital.unit === 'ms' ? `${Math.round(value)} ms` : value.toFixed(3);
      const evidence = [ev('Measured', display), ev('Good', `≤ ${vital.good}${vital.unit ? ' ' + vital.unit : ''}`), ev('Poor', `> ${vital.poor}${vital.unit ? ' ' + vital.unit : ''}`)];
      const base = { title: vital.label, key: vital.id, evidence, source: 'lighthouse' as const };
      if (value <= vital.good) outcomes.push(pass(`${vital.label} is ${display} (good).`, base));
      else if (value <= vital.poor) outcomes.push(warn(`${vital.label} is ${display} (needs improvement).`, { ...base, severity: 'medium' }));
      else outcomes.push(fail(`${vital.label} is ${display} (poor).`, base));
    }
    return outcomes;
  },
});

function severityForAudit(audit: LhAudit, weight: number): Severity {
  const savings = audit.details?.overallSavingsMs ?? 0;
  if (weight >= 7 || savings >= 1000) return 'high';
  if (weight >= 3 || savings >= 300) return 'medium';
  return 'low';
}

function stripMarkdownLinks(text: string): { text: string; links: string[] } {
  const links: string[] = [];
  const out = text.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (_m, label: string, url: string) => {
    links.push(url);
    return label;
  });
  return { text: out, links };
}

function itemEvidence(audit: LhAudit) {
  const items = audit.details?.items ?? [];
  return items.slice(0, 10).flatMap((item) => {
    const node = item.node as { snippet?: string; selector?: string } | undefined;
    const value = (typeof item.url === 'string' && item.url) || node?.snippet || node?.selector || (typeof item.label === 'string' ? item.label : null);
    return value ? [ev('Item', String(value))] : [];
  });
}

/**
 * Reports every failing Lighthouse audit of a category as its own finding.
 * `exclude` lists audits already covered by a dedicated rule.
 */
export function lighthouseAuditsRule(category: Category, lhCategory: string, exclude: string[] = []): Rule {
  return defineRule({
    id: `${category}/lighthouse-audits`,
    category,
    title: `Lighthouse ${lhCategory} audits`,
    description: `Failing audits from the Lighthouse "${lhCategory}" category, run in headless Chrome.`,
    severity: 'medium',
    recommendation: 'See the linked Lighthouse documentation for each audit.',
    references: ['https://developer.chrome.com/docs/lighthouse/overview'],
    source: 'lighthouse',
    run(ctx) {
      if (!ctx.lighthouse) return unavailable(ctx);
      return lighthouseOutcomes(ctx.lighthouse, lhCategory, new Set(exclude));
    },
  });
}

export function lighthouseOutcomes(run: LighthouseRun, lhCategory: string, exclude: Set<string>): Outcome[] {
  const cat = run.categories[lhCategory];
  if (!cat) return [{ status: 'error', message: `Lighthouse did not report the "${lhCategory}" category.` }];
  const outcomes: Outcome[] = [];
  let passed = 0;
  for (const ref of cat.auditRefs) {
    if (exclude.has(ref.id) || ref.group === 'metrics') continue;
    const audit = run.audits[ref.id];
    if (!audit || audit.score === null) continue;
    if (!['binary', 'numeric', 'metricSavings'].includes(audit.scoreDisplayMode)) continue;
    if (audit.score >= 0.9) {
      passed++;
      continue;
    }
    const { text, links } = stripMarkdownLinks(audit.description);
    const severity = severityForAudit(audit, ref.weight);
    outcomes.push({
      status: audit.score >= 0.5 ? 'warn' : 'fail',
      severity,
      key: audit.id,
      title: audit.title,
      message: audit.displayValue ? `${audit.title.replace(/\.$/, '')}: ${audit.displayValue}.` : sentence(audit.title),
      description: text,
      recommendation: text,
      references: links.length ? links : ['https://developer.chrome.com/docs/lighthouse/overview'],
      evidence: itemEvidence(audit),
      source: 'lighthouse',
    });
  }
  if (outcomes.length === 0) outcomes.push(pass(`All ${passed} applicable Lighthouse ${lhCategory} audits passed.`, { severity: 'info' }));
  return outcomes;
}

function sentence(text: string): string {
  return /[.!?]$/.test(text) ? text : `${text}.`;
}
