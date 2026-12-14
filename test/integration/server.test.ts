import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { buildServer } from '../../src/server/app.js';
import { loadEnv } from '../../src/server/env.js';
import { startFixtureSite, type FixtureSite } from '../fixtures/site.js';

let site: FixtureSite;
const dirs: string[] = [];
const apps: FastifyInstance[] = [];

beforeAll(async () => {
  site = await startFixtureSite();
});
afterAll(async () => {
  await site.close();
  await Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true })));
});
afterEach(async () => {
  await Promise.all(apps.splice(0).map((a) => a.close()));
});

async function makeApp(env: Record<string, string> = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'osa-api-'));
  dirs.push(dir);
  const app = await buildServer({ env: loadEnv({ OSA_DATA_DIR: dir, OSA_WEB_DIR: join(dir, 'no-web'), ...env }), ai: null, logger: false });
  apps.push(app);
  return app;
}

async function waitFor(app: FastifyInstance, id: string, headers: Record<string, string> = {}) {
  for (let i = 0; i < 100; i++) {
    const res = await app.inject({ method: 'GET', url: `/api/audits/${id}`, headers });
    const body = res.json() as { status: string };
    if (body.status === 'completed' || body.status === 'failed') return res.json() as { status: string; result: { findings: unknown[]; overallScore: number | null } };
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('audit did not finish');
}

describe('environment validation', () => {
  it('rejects weak tokens and bad values', () => {
    expect(() => loadEnv({ OSA_API_TOKEN: 'short' })).toThrow(/OSA_API_TOKEN/);
    expect(() => loadEnv({ PORT: 'abc' })).toThrow(/PORT/);
    expect(loadEnv({}).OSA_ALLOW_PRIVATE_TARGETS).toBe(false);
  });
});

describe('API (public mode, default)', () => {
  it('serves health and config with security headers', async () => {
    const app = await makeApp();
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'ok' });
    expect(res.headers['content-security-policy']).toContain("default-src 'self'");
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    const cfg = (await app.inject({ method: 'GET', url: '/api/config' })).json() as Record<string, unknown>;
    expect(cfg).toMatchObject({ authRequired: false, allowPrivateTargets: false });
  });

  it('rejects invalid input and blocked destinations', async () => {
    const app = await makeApp({ OSA_AUDIT_RATE_LIMIT_PER_MINUTE: '100' });
    const cases: [Record<string, unknown>, string][] = [
      [{ url: 'ftp://example.com' }, 'invalid_request'],
      [{ url: `${site.origin}/good` }, 'blocked_destination'],
      [{ url: 'http://169.254.169.254/latest/meta-data/' }, 'blocked_destination'],
      [{ url: 'http://localhost/' }, 'blocked_destination'],
      [{ url: 'http://[::1]/' }, 'blocked_destination'],
      [{ url: 'http://user:pass@example.com/' }, 'invalid_request'],
      [{ url: 'https://example.com', extra: true }, 'invalid_request'],
      [{ url: 'https://example.com', categories: ['bogus'] }, 'invalid_request'],
      [{}, 'invalid_request'],
    ];
    for (const [payload, error] of cases) {
      const res = await app.inject({ method: 'POST', url: '/api/audits', payload });
      expect(res.statusCode, JSON.stringify(payload)).toBe(400);
      expect(res.json(), JSON.stringify(payload)).toMatchObject({ error });
    }
  });

  it('returns 404 for unknown or malformed audit ids without touching the filesystem', async () => {
    const app = await makeApp();
    for (const url of ['/api/audits/00000000-0000-4000-8000-000000000000', '/api/audits/..%2F..%2Fetc%2Fpasswd', '/api/audits/abc/report.html', '/api/nope']) {
      expect((await app.inject({ method: 'GET', url })).statusCode, url).toBe(404);
    }
  });

  it('returns 501 for AI explanations when no key is configured', async () => {
    const app = await makeApp();
    const res = await app.inject({ method: 'POST', url: '/api/audits/00000000-0000-4000-8000-000000000000/explain', payload: { findingId: 'x' } });
    expect(res.statusCode).toBe(501);
  });

  it('rate limits the API', async () => {
    const app = await makeApp({ OSA_RATE_LIMIT_PER_MINUTE: '3' });
    const codes: number[] = [];
    for (let i = 0; i < 5; i++) codes.push((await app.inject({ method: 'GET', url: '/api/health' })).statusCode);
    expect(codes.slice(0, 3)).toEqual([200, 200, 200]);
    expect(codes).toContain(429);
  });

  it('limits how often audits can be created', async () => {
    const app = await makeApp({ OSA_AUDIT_RATE_LIMIT_PER_MINUTE: '2' });
    const codes: number[] = [];
    for (let i = 0; i < 3; i++) codes.push((await app.inject({ method: 'POST', url: '/api/audits', payload: { url: 'http://127.0.0.1/' } })).statusCode);
    expect(codes).toEqual([400, 400, 429]);
  });
});

describe('API authentication', () => {
  const token = 'test-token-0123456789abcdef'; // secret-scan: allow (fake test token)
  it('requires the bearer token for protected routes', async () => {
    const app = await makeApp({ OSA_API_TOKEN: token });
    expect((await app.inject({ method: 'GET', url: '/api/health' })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/audits' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/api/audits', headers: { authorization: 'Bearer wrong-token-0123456789ab' } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/api/audits', headers: { authorization: `Bearer ${token}` } })).statusCode).toBe(200);
    expect(((await app.inject({ method: 'GET', url: '/api/config' })).json() as { authRequired: boolean }).authRequired).toBe(true);
  });
});

describe('API audit lifecycle (private targets allowed for local testing)', () => {
  it('queues, runs, stores, renders and deletes an audit', async () => {
    const app = await makeApp({ OSA_ALLOW_PRIVATE_TARGETS: 'true' });
    const created = await app.inject({ method: 'POST', url: '/api/audits', payload: { url: `${site.origin}/good`, categories: ['seo', 'security'] } });
    expect(created.statusCode).toBe(202);
    const { id } = created.json() as { id: string };
    expect(created.headers.location).toBe(`/api/audits/${id}`);

    const done = await waitFor(app, id);
    expect(done.status).toBe('completed');
    expect(done.result.findings.length).toBeGreaterThan(10);

    const list = (await app.inject({ method: 'GET', url: '/api/audits' })).json() as { total: number; items: { id: string }[] };
    expect(list.items.map((i) => i.id)).toContain(id);

    const html = await app.inject({ method: 'GET', url: `/api/audits/${id}/report.html` });
    expect(html.statusCode).toBe(200);
    expect(html.headers['content-security-policy']).toContain("default-src 'none'");
    expect(html.body).toContain('<!doctype html>');
    const json = await app.inject({ method: 'GET', url: `/api/audits/${id}/report.json` });
    expect(json.headers['content-disposition']).toContain('attachment');

    expect((await app.inject({ method: 'DELETE', url: `/api/audits/${id}` })).statusCode).toBe(204);
    expect((await app.inject({ method: 'GET', url: `/api/audits/${id}` })).statusCode).toBe(404);
  });
});
