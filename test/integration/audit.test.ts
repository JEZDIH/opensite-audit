import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { request as httpRequest } from 'node:http';
import { connect } from 'node:net';
import { runAudit } from '../../src/core/audit.js';
import { BlockedDestinationError, LimitExceededError } from '../../src/core/errors.js';
import { HttpClient } from '../../src/core/net/http.js';
import { startGuardedProxy } from '../../src/core/net/proxy.js';
import { LOCAL_POLICY, PUBLIC_POLICY } from '../../src/core/net/ssrf.js';
import type { AuditResult } from '../../src/core/types.js';
import { startFixtureSite, type FixtureSite } from '../fixtures/site.js';

let site: FixtureSite;
beforeAll(async () => {
  site = await startFixtureSite();
});
afterAll(async () => site.close());

const find = (r: AuditResult, id: string) => r.findings.find((f) => f.ruleId === id || f.id === id);
const client = (over: Partial<ConstructorParameters<typeof HttpClient>[0]> = {}) =>
  new HttpClient({ policy: LOCAL_POLICY, timeoutMs: 5000, maxRequests: 50, maxBodyBytes: 1024 * 1024, maxRedirects: 5, ...over });

describe('runAudit against the fixture site', () => {
  let good: AuditResult;
  let bad: AuditResult;
  beforeAll(async () => {
    [good, bad] = await Promise.all([
      runAudit({ url: `${site.origin}/good`, policy: LOCAL_POLICY, options: { lighthouse: 'off' } }),
      runAudit({ url: `${site.origin}/bad`, policy: LOCAL_POLICY, options: { lighthouse: 'off' } }),
    ]);
  });

  it('produces a complete, well-formed result', () => {
    expect(good.fatalError).toBeNull();
    expect(good.schemaVersion).toBe(1);
    expect(good.scores.map((s) => s.category).sort()).toEqual(['accessibility', 'performance', 'security', 'seo']);
    expect(good.findings.length).toBeGreaterThan(40);
    expect(good.vitals).toBeNull();
  });

  it('marks Lighthouse-only checks as not performed instead of inventing values', () => {
    const vitals = find(good, 'performance/core-web-vitals');
    expect(vitals?.status).toBe('skipped');
  });

  it('scores the good page higher than the bad page in every category', () => {
    for (const cat of ['security', 'seo', 'accessibility', 'performance'] as const) {
      const g = good.scores.find((s) => s.category === cat)!.score!;
      const b = bad.scores.find((s) => s.category === cat)!.score!;
      expect(g, cat).toBeGreaterThan(b);
    }
  });

  it('detects real problems on the bad page', () => {
    expect(find(bad, 'security/cors')?.status).toBe('fail');
    expect(find(bad, 'security/cookies')?.status).toBe('fail');
    expect(find(bad, 'security/server-disclosure')?.status).not.toBe('pass');
    expect(find(bad, 'seo/title')?.status).toBe('fail');
    expect(find(bad, 'accessibility/html-lang')?.status).toBe('fail');
    expect(find(bad, 'accessibility/zoom')?.status).toBe('fail');
    expect(find(bad, 'performance/render-blocking')?.status).not.toBe('pass');
  });

  it('passes the checks the good page satisfies', () => {
    for (const id of ['seo/title', 'seo/meta-description', 'seo/canonical', 'seo/robots-txt', 'seo/sitemap', 'accessibility/html-lang', 'accessibility/image-alt', 'accessibility/form-labels', 'seo/structured-data']) {
      expect(find(good, id)?.status, id).toBe('pass');
    }
  });

  it('honours rule configuration', async () => {
    const r = await runAudit({
      url: `${site.origin}/good`,
      policy: LOCAL_POLICY,
      options: { lighthouse: 'off', categories: ['seo'], rules: { 'seo/title': 'off', 'seo/broken-links': 'critical' } },
    });
    expect(r.scores.map((s) => s.category)).toEqual(['seo']);
    expect(find(r, 'seo/title')).toMatchObject({ status: 'skipped', message: 'Disabled by configuration.' });
    expect(find(r, 'seo/broken-links')?.severity).toBe('critical');
    expect(r.findings.every((f) => f.category === 'seo')).toBe(true);
  });

  it('reports unreachable targets as fatal errors and non-HTML responses as notes', async () => {
    const missing = await runAudit({ url: `${site.origin}/does-not-exist`, policy: LOCAL_POLICY, options: { lighthouse: 'off' } });
    expect(missing.page?.statusCode).toBe(404);
    expect(missing.findings.find((f) => f.ruleId.startsWith('seo/') && f.status === 'fail')).toBeTruthy();
    const json = await runAudit({ url: `${site.origin}/json`, policy: LOCAL_POLICY, options: { lighthouse: 'off' } });
    expect(json.fatalError).toBeNull();
    expect(json.notes.join(' ')).toMatch(/not HTML/);
    const closed = await runAudit({ url: 'http://127.0.0.1:1/', policy: LOCAL_POLICY, options: { lighthouse: 'off', timeoutMs: 3000 } });
    expect(closed.fatalError).toBeTruthy();
    expect(closed.overallScore).toBeNull();
  });

  it('refuses private targets under the public policy before making any request', async () => {
    await expect(runAudit({ url: `${site.origin}/good`, policy: PUBLIC_POLICY })).rejects.toBeInstanceOf(BlockedDestinationError);
  });
});

describe('HttpClient guards', () => {
  it('blocks loopback under the public policy at connect time', async () => {
    const c = client({ policy: { allowPrivate: false, allowedPorts: null } });
    await expect(c.fetch(`${site.origin}/good`)).rejects.toThrow(/blocked|not allowed|private|loopback/i);
  });

  it('follows redirects and records the chain', async () => {
    const res = await client().fetch(`${site.origin}/redirect`);
    expect(res.status).toBe(200);
    expect(res.redirectChain.length).toBe(1);
    expect(res.url).toMatch(/\/good$/);
  });

  it('stops redirect loops at maxRedirects', async () => {
    await expect(client({ maxRedirects: 3 }).fetch(`${site.origin}/loop`)).rejects.toThrow(/redirect/i);
  });

  it('truncates oversized bodies', async () => {
    const res = await client({ maxBodyBytes: 64 * 1024 }).fetch(`${site.origin}/huge`);
    expect(res.truncated).toBe(true);
    expect(res.body!.length).toBeLessThanOrEqual(64 * 1024);
  });

  it('enforces the request budget', async () => {
    const c = client({ maxRequests: 1 });
    await c.fetch(`${site.origin}/good`);
    await expect(c.fetch(`${site.origin}/about`)).rejects.toBeInstanceOf(LimitExceededError);
  });
});

describe('guarded forward proxy', () => {
  it('refuses CONNECT and plain HTTP to loopback under the public policy', async () => {
    const proxy = await startGuardedProxy(PUBLIC_POLICY);
    try {
      const { port, hostname } = new URL(proxy.url);
      const connectStatus = await new Promise<string>((resolve, reject) => {
        const sock = connect(Number(port), hostname, () => sock.write(`CONNECT 127.0.0.1:${site.port} HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n`));
        sock.once('data', (d) => {
          resolve(d.toString().split('\r\n')[0] ?? '');
          sock.destroy();
        });
        sock.once('error', reject);
      });
      expect(connectStatus).not.toMatch(/ 200 /);
      const httpStatus = await new Promise<number>((resolve, reject) => {
        const req = httpRequest({ host: hostname, port: Number(port), path: `http://127.0.0.1:${site.port}/good`, headers: { host: `127.0.0.1:${site.port}` } }, (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        });
        req.on('error', reject);
        req.end();
      });
      expect(httpStatus).toBeGreaterThanOrEqual(400);
      expect(proxy.blocked.length).toBeGreaterThanOrEqual(2);
    } finally {
      await proxy.close();
    }
  });
});
