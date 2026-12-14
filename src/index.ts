/** Public programmatic API of OpenSite Audit. */
export { runAudit } from './core/audit.js';
export type { RunAuditInput } from './core/audit.js';
export { BUILTIN_RULES, ruleCatalog } from './core/checks/index.js';
export { defineRule, pass, fail, warn, info, skip, ev, evidenceList } from './core/rule.js';
export type { Rule, RuleContext, Outcome } from './core/rule.js';
export { auditConfigSchema, loadConfigFile, resolveOptions, DEFAULT_OPTIONS } from './core/config.js';
export type { AuditConfig, AuditOptions } from './core/config.js';
export { PUBLIC_POLICY, LOCAL_POLICY, validateUrl } from './core/net/ssrf.js';
export type { NetworkPolicy } from './core/net/ssrf.js';
export { renderHtmlReport } from './report/html.js';
export { scanDependencies } from './core/deps/osv.js';
export * from './core/types.js';
export { VERSION } from './core/version.js';
