import { atLeast } from '../core/severity.js';
import type { AuditResult, Severity } from '../core/types.js';

export interface ThresholdResult {
  passed: boolean;
  reasons: string[];
}

/** Evaluates CI thresholds: any failing finding at/above `failOn`, or overall score below `minScore`. */
export function evaluateThresholds(result: AuditResult, failOn?: Severity, minScore?: number): ThresholdResult {
  const reasons: string[] = [];
  if (result.fatalError) reasons.push(`audit failed: ${result.fatalError}`);
  if (failOn) {
    const offending = result.findings.filter((f) => f.status === 'fail' && atLeast(f.severity, failOn));
    if (offending.length) reasons.push(`${offending.length} failed check(s) at severity "${failOn}" or higher`);
  }
  if (minScore !== undefined && result.overallScore !== null && result.overallScore < minScore) {
    reasons.push(`overall score ${result.overallScore} is below the minimum of ${minScore}`);
  }
  return { passed: reasons.length === 0, reasons };
}
