/**
 * Shared domain types for the audit engine. Everything rendered by the CLI,
 * the API and the dashboard is derived from these structures.
 */

export const CATEGORIES = ['security', 'performance', 'seo', 'accessibility'] as const;
export type Category = (typeof CATEGORIES)[number];

export const SEVERITIES = ['critical', 'high', 'medium', 'low', 'info'] as const;
export type Severity = (typeof SEVERITIES)[number];

/**
 * - `pass`: the check ran and found no problem.
 * - `fail`: the check ran and found a problem.
 * - `warn`: the check ran and found something worth reviewing (not clearly wrong).
 * - `info`: the check ran and reports a fact without judgement.
 * - `error`: the check could not complete (network failure, unparsable data...). No verdict.
 * - `skipped`: the check was not performed (disabled, not applicable, dependency unavailable).
 */
export const STATUSES = ['pass', 'fail', 'warn', 'info', 'error', 'skipped'] as const;
export type CheckStatus = (typeof STATUSES)[number];

export interface Evidence {
  /** Short label, e.g. "Header" or "Element". */
  label: string;
  /** Raw value observed on the target. Always treated as untrusted text by renderers. */
  value: string;
}

export interface Finding {
  /** Unique within one audit: `${ruleId}` or `${ruleId}#n` when a rule yields several. */
  id: string;
  ruleId: string;
  category: Category;
  title: string;
  status: CheckStatus;
  severity: Severity;
  /** One-sentence summary of what was observed. */
  message: string;
  /** Why this matters. */
  description: string;
  /** How to fix it. Empty for passing checks. */
  recommendation: string;
  evidence: Evidence[];
  /** Links to authoritative documentation (MDN, WCAG, web.dev...). */
  references: string[];
  /** Where the result came from. */
  source: 'static' | 'network' | 'tls' | 'lighthouse';
  /** Optional WCAG success criterion, e.g. "1.1.1". */
  wcag?: string;
}

export interface CategoryScore {
  category: Category;
  /** 0-100, or null when no check in the category produced a verdict. */
  score: number | null;
  counts: Record<CheckStatus, number>;
  /** Lighthouse category score (0-100) when Lighthouse ran. Reported separately, never blended. */
  lighthouseScore: number | null;
}

export interface WebVitals {
  /** Values are lab measurements from Lighthouse, not field (CrUX) data. */
  source: 'lighthouse-lab';
  lcpMs: number | null;
  cls: number | null;
  tbtMs: number | null;
  fcpMs: number | null;
  speedIndexMs: number | null;
  ttiMs: number | null;
}

export interface PageMeta {
  requestedUrl: string;
  finalUrl: string;
  statusCode: number;
  redirectChain: string[];
  contentType: string | null;
  responseTimeMs: number;
  htmlBytes: number;
  title: string | null;
}

export interface AuditResult {
  id: string;
  /** Schema version of this object, bumped on breaking changes. */
  schemaVersion: 1;
  toolVersion: string;
  url: string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  categories: Category[];
  page: PageMeta | null;
  scores: CategoryScore[];
  overallScore: number | null;
  findings: Finding[];
  vitals: WebVitals | null;
  /** Non-fatal notes about the run, e.g. "Lighthouse not installed". */
  notes: string[];
  /** Set when the target could not be fetched at all. */
  fatalError: string | null;
}

export type AuditStatus = 'queued' | 'running' | 'completed' | 'failed';

export interface AuditSummary {
  id: string;
  url: string;
  status: AuditStatus;
  startedAt: string;
  finishedAt: string | null;
  overallScore: number | null;
  scores: Pick<CategoryScore, 'category' | 'score'>[];
  failCount: number;
  error: string | null;
}
