import { SEVERITY_RANK } from '../core/severity.js';
import type { AuditResult, Finding, Severity } from '../core/types.js';

export function problems(result: AuditResult): Finding[] {
  return result.findings
    .filter((f) => f.status === 'fail' || f.status === 'warn')
    .sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] || (a.status === 'fail' ? -1 : 1));
}

export function countBySeverity(findings: Finding[]): Record<Severity, number> {
  const counts: Record<Severity, number> = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
  for (const f of findings) if (f.status === 'fail' || f.status === 'warn') counts[f.severity]++;
  return counts;
}

export function scoreLabel(score: number | null): string {
  if (score === null) return 'No data';
  if (score >= 90) return 'Good';
  if (score >= 50) return 'Needs work';
  return 'Poor';
}

export const CATEGORY_LABEL: Record<string, string> = {
  security: 'Security',
  performance: 'Performance',
  seo: 'SEO',
  accessibility: 'Accessibility',
};

export const STATUS_LABEL: Record<string, string> = {
  pass: 'Passed',
  fail: 'Failed',
  warn: 'Warning',
  info: 'Info',
  error: 'Not completed',
  skipped: 'Not performed',
};

/** Lighthouse category shown next to each OpenSite category (security maps to "best practices"). */
export const LIGHTHOUSE_LABEL: Record<string, string> = {
  security: 'Lighthouse best practices',
  performance: 'Lighthouse',
  seo: 'Lighthouse',
  accessibility: 'Lighthouse',
};
