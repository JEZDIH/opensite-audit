import { brotliDecompressSync, gunzipSync, inflateSync, inflateRawSync } from 'node:zlib';
import { Agent, request } from 'undici';
import type { Dispatcher } from 'undici';
import { LimitExceededError } from '../errors.js';
import { VERSION } from '../version.js';
import { createGuardedLookup, validateUrl } from './ssrf.js';
import type { NetworkPolicy } from './ssrf.js';

export const USER_AGENT = `OpenSiteAudit/${VERSION} (+https://github.com/JEZDIH/opensite-audit)`;

export interface HttpClientOptions {
  policy: NetworkPolicy;
  timeoutMs: number;
  /** Maximum number of HTTP requests this client may make (per audit). */
  maxRequests: number;
  /** Maximum response body size kept in memory, in bytes (compressed and decompressed). */
  maxBodyBytes: number;
  maxRedirects: number;
}

export interface FetchOptions {
  method?: 'GET' | 'HEAD';
  headers?: Record<string, string>;
  /** Follow redirects (each hop is re-validated against the policy). Default true. */
  followRedirects?: boolean;
  /** Read the body. Default true for GET. */
  readBody?: boolean;
  maxBodyBytes?: number;
}

export interface HttpResponse {
  requestedUrl: string;
  url: string;
  status: number;
  headers: Record<string, string | string[]>;
  /** Decompressed body (possibly truncated), or null when not read. */
  body: Buffer | null;
  /** Bytes received on the wire (before decompression), when the body was read. */
  transferBytes: number | null;
  truncated: boolean;
  redirectChain: string[];
  timeMs: number;
}

/** Normalised header access helpers (undici returns lower-cased names). */
export function header(res: Pick<HttpResponse, 'headers'>, name: string): string | null {
  const value = res.headers[name.toLowerCase()];
  if (value === undefined) return null;
  return Array.isArray(value) ? value.join(', ') : value;
}

export function headerList(res: Pick<HttpResponse, 'headers'>, name: string): string[] {
  const value = res.headers[name.toLowerCase()];
  if (value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}

function decompress(raw: Buffer, encoding: string | null, maxBytes: number): Buffer {
  const enc = (encoding ?? '').trim().toLowerCase();
  const opts = { maxOutputLength: maxBytes };
  try {
    if (enc === 'gzip' || enc === 'x-gzip') return gunzipSync(raw, opts);
    if (enc === 'br') return brotliDecompressSync(raw, opts);
    if (enc === 'deflate') {
      try {
        return inflateSync(raw, opts);
      } catch {
        return inflateRawSync(raw, opts);
      }
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE') {
      throw new LimitExceededError(`Decompressed response exceeds ${maxBytes} bytes`);
    }
    throw error;
  }
  return raw;
}

/**
 * HTTP client used by all checks. It enforces the network policy on every hop,
 * pins DNS resolution to validated addresses, caps body sizes, applies timeouts and
 * counts requests against a per-audit budget.
 */
export class HttpClient {
  readonly options: HttpClientOptions;
  private readonly dispatcher: Dispatcher;
  private requestCount = 0;
  private readonly cache = new Map<string, Promise<HttpResponse>>();

  constructor(options: HttpClientOptions) {
    this.options = options;
    this.dispatcher = new Agent({
      connect: { lookup: createGuardedLookup(options.policy), timeout: options.timeoutMs },
      headersTimeout: options.timeoutMs,
      bodyTimeout: options.timeoutMs,
      connections: 6,
    });
  }

  get requestsMade(): number {
    return this.requestCount;
  }

  /** GET with an in-memory cache so several checks can share one response. */
  getCached(url: string, options: Omit<FetchOptions, 'method'> = {}): Promise<HttpResponse> {
    const key = `${url}|${JSON.stringify(options.headers ?? {})}|${options.followRedirects ?? true}`;
    let pending = this.cache.get(key);
    if (!pending) {
      pending = this.fetch(url, { ...options, method: 'GET' });
      this.cache.set(key, pending);
      pending.catch(() => this.cache.delete(key));
    }
    return pending;
  }

  async fetch(url: string, options: FetchOptions = {}): Promise<HttpResponse> {
    const method = options.method ?? 'GET';
    const follow = options.followRedirects ?? true;
    const readBody = options.readBody ?? method === 'GET';
    const maxBody = Math.min(options.maxBodyBytes ?? this.options.maxBodyBytes, this.options.maxBodyBytes);
    const chain: string[] = [];
    const started = performance.now();
    let current = url;

    for (let hop = 0; ; hop++) {
      if (this.requestCount >= this.options.maxRequests) {
        throw new LimitExceededError(`Request budget of ${this.options.maxRequests} requests exhausted`);
      }
      // Re-validate every hop: redirects to blocked destinations are refused.
      const target = validateUrl(current, this.options.policy);
      this.requestCount++;

      const res = await request(target, {
        method,
        dispatcher: this.dispatcher,
        headers: {
          'user-agent': USER_AGENT,
          accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'accept-encoding': 'gzip, deflate, br',
          ...options.headers,
        },
        signal: AbortSignal.timeout(this.options.timeoutMs * 2),
      });

      const headers = res.headers as Record<string, string | string[]>;
      const location = headers.location;
      if (follow && res.statusCode >= 300 && res.statusCode < 400 && location) {
        await res.body.dump({ limit: 64 * 1024 }).catch(() => undefined);
        if (hop >= this.options.maxRedirects) {
          throw new LimitExceededError(`Too many redirects (more than ${this.options.maxRedirects})`);
        }
        chain.push(target.href);
        current = new URL(Array.isArray(location) ? location[0]! : location, target).href;
        continue;
      }

      let body: Buffer | null = null;
      let transferBytes: number | null = null;
      let truncated = false;
      if (readBody && method !== 'HEAD') {
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const chunk of res.body) {
          const buf = chunk as Buffer;
          size += buf.length;
          if (size > maxBody) {
            chunks.push(buf.subarray(0, buf.length - (size - maxBody)));
            truncated = true;
            break;
          }
          chunks.push(buf);
        }
        if (truncated) res.body.destroy();
        const raw = Buffer.concat(chunks);
        transferBytes = truncated ? null : raw.length;
        const encoding = Array.isArray(headers['content-encoding'])
          ? (headers['content-encoding'][0] ?? null)
          : (headers['content-encoding'] ?? null);
        body = truncated ? raw : decompress(raw, encoding, maxBody);
      } else {
        await res.body.dump({ limit: 64 * 1024 }).catch(() => undefined);
      }

      return {
        requestedUrl: url,
        url: target.href,
        status: res.statusCode,
        headers,
        body,
        transferBytes,
        truncated,
        redirectChain: chain,
        timeMs: Math.round(performance.now() - started),
      };
    }
  }

  async close(): Promise<void> {
    await this.dispatcher.close().catch(() => undefined);
  }
}
