import { SEVERITY_WEIGHT } from './severity.js';
import { STATUSES } from './types.js';
import type { Category, CategoryScore, CheckStatus, Finding } from './types.js';

/**
 * Category score = weighted share of checks that passed.
 *
 * Every finding with a verdict (pass / warn / fail) contributes its severity weight to the
 * possible total; a pass earns the full weight, a warning half, a failure nothing. Findings
 * with status info / error / skipped carry no verdict and do not affect the score. Any critical
 * failure caps the category at 49 so a single severe issue can never hide behind many passes.
 * A category with no verdicts has a `null` score ("not enough data"), never a fabricated number.
 */
export function scoreCategory(category: Category, findings: Finding[], lighthouseScore: number | null): CategoryScore {
  const counts = Object.fromEntries(STATUSES.map((s) => [s, 0])) as Record<CheckStatus, number>;
  let possible = 0;
  let earned = 0;
  let critical = false;
  for (const finding of findings) {
    if (finding.category !== category) continue;
    counts[finding.status]++;
    const weight = SEVERITY_WEIGHT[finding.severity];
    if (weight === 0) continue;
    if (finding.status === 'pass') {
      possible += weight;
      earned += weight;
    } else if (finding.status === 'warn') {
      possible += weight;
      earned += weight / 2;
    } else if (finding.status === 'fail') {
      possible += weight;
      if (finding.severity === 'critical') critical = true;
    }
  }
  let score: number | null = possible === 0 ? null : Math.round((earned / possible) * 100);
  if (score !== null && critical) score = Math.min(score, 49);
  return { category, score, counts, lighthouseScore };
}

export function overallScore(scores: CategoryScore[]): number | null {
  const values = scores.map((s) => s.score).filter((s): s is number => s !== null);
  if (values.length === 0) return null;
  return Math.round(values.reduce((a, b) => a + b, 0) / values.length);
}
