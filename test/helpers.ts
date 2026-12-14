import { DEFAULT_OPTIONS } from '../src/core/config.js';
import { silentLogger } from '../src/core/logger.js';
import { HttpClient } from '../src/core/net/http.js';
import type { HttpResponse } from '../src/core/net/http.js';
import { LOCAL_POLICY } from '../src/core/net/ssrf.js';
import { parsePage } from '../src/core/page.js';
import type { Outcome, Rule, RuleContext } from '../src/core/rule.js';

export function fakeResponse(html: string, headers: Record<string, string | string[]> = {}, url = 'https://site.test/'): HttpResponse {
  return {
    requestedUrl: url,
    url,
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8', ...headers },
    body: Buffer.from(html),
    transferBytes: html.length,
    truncated: false,
    redirectChain: [],
    timeMs: 120,
  };
}

/** Builds a RuleContext for a static HTML document (no network access unless a rule needs it). */
export function contextFor(html: string, headers: Record<string, string | string[]> = {}, url = 'https://site.test/'): RuleContext {
  const memo = new Map<string, Promise<unknown>>();
  return {
    url: new URL(url),
    page: parsePage(fakeResponse(html, headers, url)),
    http: new HttpClient({ policy: LOCAL_POLICY, timeoutMs: 2000, maxRequests: 0, maxBodyBytes: 1024 * 1024, maxRedirects: 2 }),
    options: { ...DEFAULT_OPTIONS },
    policy: LOCAL_POLICY,
    lighthouse: null,
    lighthouseUnavailableReason: 'disabled in tests',
    logger: silentLogger(),
    memo<T>(key: string, compute: () => Promise<T>) {
      if (!memo.has(key)) memo.set(key, compute());
      return memo.get(key) as Promise<T>;
    },
  };
}

export async function runRule(rule: Rule, html: string, headers: Record<string, string | string[]> = {}, url?: string): Promise<Outcome> {
  const result = await rule.run(contextFor(html, headers, url));
  return Array.isArray(result) ? result[0]! : result;
}

export const page = (body: string, head = '') => `<!doctype html><html lang="en"><head><title>Test page title</title>${head}</head><body>${body}</body></html>`;
