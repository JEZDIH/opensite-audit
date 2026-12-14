import type { Logger } from 'pino';
import type { AuditOptions } from './config.js';
import type { HttpClient } from './net/http.js';
import type { NetworkPolicy } from './net/ssrf.js';
import type { PageSnapshot } from './page.js';
import type { LighthouseRun } from './lighthouse.js';
import type { Category, CheckStatus, Evidence, Finding, Severity } from './types.js';

export interface RuleContext {
  /** URL as requested (after normalisation). */
  url: URL;
  page: PageSnapshot;
  http: HttpClient;
  options: AuditOptions;
  policy: NetworkPolicy;
  /** Lighthouse output when it ran successfully, otherwise null. */
  lighthouse: LighthouseRun | null;
  /** Why Lighthouse data is unavailable (not installed, disabled, failed...). */
  lighthouseUnavailableReason: string | null;
  logger: Logger;
  /** Shares an async computation between rules (e.g. one robots.txt fetch). */
  memo<T>(key: string, compute: () => Promise<T>): Promise<T>;
}

export interface Outcome {
  status: CheckStatus;
  message: string;
  /** Overrides the rule's default severity for this outcome. */
  severity?: Severity;
  /** Overrides the rule title (used by rules that report several distinct items). */
  title?: string;
  description?: string;
  recommendation?: string;
  evidence?: Evidence[];
  references?: string[];
  source?: Finding['source'];
  wcag?: string;
  /** Distinguishes several outcomes of one rule, e.g. a Lighthouse audit id. */
  key?: string;
}

export interface Rule {
  /** `<category>/<kebab-name>`, stable across releases: used in configs. */
  id: string;
  category: Category;
  title: string;
  /** Why the check matters, in plain language. */
  description: string;
  /** Severity of a failure. */
  severity: Severity;
  /** Default remediation advice. */
  recommendation: string;
  references: string[];
  wcag?: string;
  source?: Finding['source'];
  run(ctx: RuleContext): Promise<Outcome | Outcome[]> | Outcome | Outcome[];
}

export function defineRule(rule: Rule): Rule {
  if (!/^[a-z]+\/[a-z0-9-]+$/.test(rule.id) || !rule.id.startsWith(`${rule.category}/`)) {
    throw new Error(`Invalid rule id "${rule.id}" for category "${rule.category}"`);
  }
  return rule;
}

type Extra = Omit<Outcome, 'status' | 'message'>;

export const pass = (message: string, extra: Extra = {}): Outcome => ({ status: 'pass', message, ...extra });
export const fail = (message: string, extra: Extra = {}): Outcome => ({ status: 'fail', message, ...extra });
export const warn = (message: string, extra: Extra = {}): Outcome => ({ status: 'warn', message, ...extra });
export const info = (message: string, extra: Extra = {}): Outcome => ({ status: 'info', message, ...extra });
export const skip = (message: string, extra: Extra = {}): Outcome => ({ status: 'skipped', message, ...extra });

const MAX_EVIDENCE = 15;

/** Builds an evidence list, truncating long lists with a summary entry. */
export function evidenceList(label: string, values: string[], max = MAX_EVIDENCE): Evidence[] {
  const list = values.slice(0, max).map((value) => ({ label, value: value.length > 300 ? `${value.slice(0, 299)}…` : value }));
  if (values.length > max) list.push({ label: 'More', value: `…and ${values.length - max} more` });
  return list;
}

export const ev = (label: string, value: string | number | null | undefined): Evidence => ({
  label,
  value: value === null || value === undefined ? '(none)' : String(value),
});
