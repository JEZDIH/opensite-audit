import type { Severity } from './types.js';

export const SEVERITY_RANK: Record<Severity, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
  info: 0,
};

/** Points deducted from a category score for a failing check of a given severity. */
export const SEVERITY_WEIGHT: Record<Severity, number> = {
  critical: 25,
  high: 15,
  medium: 8,
  low: 3,
  info: 0,
};

export const SEVERITY_LABEL: Record<Severity, string> = {
  critical: 'Critical — exploitable or blocking; fix immediately',
  high: 'High — significant risk or impact; fix soon',
  medium: 'Medium — noticeable impact; plan a fix',
  low: 'Low — minor improvement',
  info: 'Informational — no action required',
};

export function atLeast(severity: Severity, threshold: Severity): boolean {
  return SEVERITY_RANK[severity] >= SEVERITY_RANK[threshold];
}
