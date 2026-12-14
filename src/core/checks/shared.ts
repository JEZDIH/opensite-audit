import { header } from '../net/http.js';
import type { HttpResponse } from '../net/http.js';
import { inspectTls } from '../net/tls.js';
import type { TlsInfo } from '../net/tls.js';
import { errorMessage } from '../errors.js';
import type { RuleContext } from '../rule.js';

export function isHttps(ctx: RuleContext): boolean {
  return ctx.page.finalUrl.protocol === 'https:';
}

export function mainHeader(ctx: RuleContext, name: string): string | null {
  return header(ctx.page.response, name);
}

export function getTls(ctx: RuleContext): Promise<TlsInfo> {
  const { hostname, port } = ctx.page.finalUrl;
  return ctx.memo(`tls:${hostname}:${port}`, () =>
    inspectTls(hostname.replace(/^\[|\]$/g, ''), Number(port || 443), ctx.policy, ctx.options.timeoutMs),
  );
}

export interface TextResource {
  url: string;
  status: number | null;
  body: string | null;
  response: HttpResponse | null;
  error: string | null;
}

/** Fetches a same-site text resource (robots.txt, sitemap...) once per audit. */
export function getText(ctx: RuleContext, url: string, maxBytes = 2 * 1024 * 1024): Promise<TextResource> {
  return ctx.memo(`text:${url}`, async () => {
    try {
      const response = await ctx.http.fetch(url, { maxBodyBytes: maxBytes, headers: { accept: 'text/plain,application/xml,text/xml,*/*;q=0.5' } });
      return { url, status: response.status, body: response.body?.toString('utf8') ?? null, response, error: null };
    } catch (error) {
      return { url, status: null, body: null, response: null, error: errorMessage(error) };
    }
  });
}

export interface RobotsInfo {
  resource: TextResource;
  sitemaps: string[];
  /** Disallow rules that apply to all user agents. */
  disallowAll: boolean;
  groups: { agents: string[]; disallow: string[]; allow: string[] }[];
}

export function parseRobots(text: string): Omit<RobotsInfo, 'resource'> {
  const groups: RobotsInfo['groups'] = [];
  const sitemaps: string[] = [];
  let current: RobotsInfo['groups'][number] | null = null;
  let lastWasAgent = false;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const field = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();
    if (field === 'sitemap') {
      if (value) sitemaps.push(value);
      continue;
    }
    if (field === 'user-agent') {
      if (!current || !lastWasAgent) {
        current = { agents: [], disallow: [], allow: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!current) continue;
    if (field === 'disallow') current.disallow.push(value);
    if (field === 'allow') current.allow.push(value);
  }
  const star = groups.filter((g) => g.agents.includes('*'));
  const disallowAll = star.some((g) => g.disallow.includes('/') && !g.allow.some((a) => a === '/' || a === '/*'));
  return { sitemaps, disallowAll, groups };
}

export function getRobots(ctx: RuleContext): Promise<RobotsInfo> {
  return ctx.memo('robots', async () => {
    const resource = await getText(ctx, new URL('/robots.txt', ctx.page.finalUrl).href, 512 * 1024);
    const ok = resource.status !== null && resource.status >= 200 && resource.status < 300 && resource.body !== null;
    const isText = ok && !/^\s*<(!doctype|html)/i.test(resource.body!);
    return { resource, ...(isText ? parseRobots(resource.body!) : { sitemaps: [], disallowAll: false, groups: [] }) };
  });
}

export interface AssetSample {
  url: string;
  kind: 'script' | 'stylesheet' | 'image';
  status: number | null;
  contentType: string | null;
  contentEncoding: string | null;
  cacheControl: string | null;
  expires: string | null;
  /** Bytes on the wire when known (content-length or measured). */
  transferBytes: number | null;
  /** Decompressed size when the body was downloaded. */
  bytes: number | null;
  body: string | null;
  error: string | null;
}

/**
 * Downloads a bounded sample of the page's scripts and stylesheets and requests headers for
 * images. Shared by caching, compression, minification and image checks.
 */
export function sampleAssets(ctx: RuleContext): Promise<AssetSample[]> {
  return ctx.memo('assets', async () => {
    const max = ctx.options.maxAssets;
    const seen = new Set<string>();
    const queue: { url: string; kind: AssetSample['kind'] }[] = [];
    const push = (url: string | null, kind: AssetSample['kind']) => {
      if (!url || seen.has(url) || !/^https?:/.test(url)) return;
      seen.add(url);
      queue.push({ url, kind });
    };
    for (const s of ctx.page.scripts) push(s.absoluteUrl, 'script');
    for (const s of ctx.page.stylesheets) push(s.absoluteUrl, 'stylesheet');
    for (const i of ctx.page.images) push(i.absoluteUrl, 'image');
    const selected = queue.slice(0, max);
    return mapLimit(selected, 5, async ({ url, kind }): Promise<AssetSample> => {
      try {
        const res = await ctx.http.fetch(url, {
          method: kind === 'image' ? 'HEAD' : 'GET',
          maxBodyBytes: 3 * 1024 * 1024,
          headers: { accept: kind === 'image' ? 'image/avif,image/webp,image/*,*/*;q=0.8' : '*/*' },
        });
        const length = header(res, 'content-length');
        return {
          url,
          kind,
          status: res.status,
          contentType: header(res, 'content-type'),
          contentEncoding: header(res, 'content-encoding'),
          cacheControl: header(res, 'cache-control'),
          expires: header(res, 'expires'),
          transferBytes: res.transferBytes ?? (length ? Number(length) : null),
          bytes: res.body ? res.body.length : null,
          body: res.body && !res.truncated ? res.body.toString('utf8') : null,
          error: null,
        };
      } catch (error) {
        return { url, kind, status: null, contentType: null, contentEncoding: null, cacheControl: null, expires: null, transferBytes: null, bytes: null, body: null, error: errorMessage(error) };
      }
    });
  });
}

/** Runs `fn` over `items` with at most `limit` concurrent executions, preserving order. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index]!, index);
    }
  });
  await Promise.all(workers);
  return results;
}

export function sameSite(a: URL, b: URL): boolean {
  const strip = (h: string) => h.replace(/^www\./, '');
  return strip(a.hostname) === strip(b.hostname);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}
