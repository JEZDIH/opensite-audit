/** Content-Security-Policy parsing and analysis helpers. */

export type CspPolicy = Map<string, string[]>;

export function parseCsp(value: string): CspPolicy {
  const policy: CspPolicy = new Map();
  // Multiple policies (comma-joined headers) are each enforced; we merge for analysis of the first.
  const first = value.split(',')[0] ?? '';
  for (const part of first.split(';')) {
    const tokens = part.trim().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) continue;
    const name = tokens[0]!.toLowerCase();
    if (!policy.has(name)) policy.set(name, tokens.slice(1));
  }
  return policy;
}

/** Effective source list for a fetch directive, honouring the default-src fallback. */
export function effectiveSources(policy: CspPolicy, directive: string): string[] | null {
  if (policy.has(directive)) return policy.get(directive)!;
  if (directive === 'script-src-elem' || directive === 'script-src-attr') {
    if (policy.has('script-src')) return policy.get('script-src')!;
  }
  return policy.get('default-src') ?? null;
}

export interface ScriptSrcIssue {
  severity: 'high' | 'medium';
  message: string;
}

export function analyzeScriptSrc(policy: CspPolicy): ScriptSrcIssue[] {
  const sources = effectiveSources(policy, 'script-src');
  if (!sources) return [{ severity: 'high', message: 'No script-src or default-src directive: scripts from any origin are allowed' }];
  const lower = sources.map((s) => s.toLowerCase());
  const hasNonceOrHash = lower.some((s) => /^'(nonce|sha256|sha384|sha512)-/.test(s));
  const strictDynamic = lower.includes("'strict-dynamic'");
  const issues: ScriptSrcIssue[] = [];
  // With a nonce/hash, browsers ignore 'unsafe-inline' (CSP2+), so it is only a fallback.
  if (lower.includes("'unsafe-inline'") && !hasNonceOrHash) {
    issues.push({ severity: 'high', message: "'unsafe-inline' allows inline scripts, which defeats CSP's XSS protection" });
  }
  if (lower.includes("'unsafe-eval'")) {
    issues.push({ severity: 'medium', message: "'unsafe-eval' allows eval() and similar string-to-code APIs" });
  }
  if (!strictDynamic) {
    const wildcards = sources.filter((s) => s === '*' || /^(https?|data|blob):?$/i.test(s));
    if (wildcards.length) {
      issues.push({ severity: 'high', message: `Overly broad script sources: ${wildcards.join(' ')}` });
    }
  }
  return issues;
}
