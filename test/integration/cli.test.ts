import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startFixtureSite, type FixtureSite } from '../fixtures/site.js';

const CLI = resolve('dist/cli/index.js');
let site: FixtureSite;
let dir: string;

beforeAll(async () => {
  if (!existsSync(CLI)) throw new Error('dist/cli/index.js is missing: run `npm run build` before the CLI tests.');
  site = await startFixtureSite();
  dir = await mkdtemp(join(tmpdir(), 'osa-cli-'));
});
afterAll(async () => {
  await site.close();
  await rm(dir, { recursive: true, force: true });
});

function run(args: string[]): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((done) => {
    const child = spawn(process.execPath, [CLI, ...args], { env: { ...process.env, OSA_DATA_DIR: dir, NO_COLOR: '1', OSA_LOG_LEVEL: 'silent' } });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('close', (code) => done({ code, stdout, stderr }));
  });
}

describe('CLI', () => {
  it('prints its version and help', async () => {
    const v = await run(['--version']);
    expect(v.code).toBe(0);
    expect(v.stdout.trim()).toBe(JSON.parse(await readFile('package.json', 'utf8')).version);
    expect((await run(['--help'])).stdout).toContain('audit');
  });

  it('audits a site and writes JSON, HTML and Markdown reports', async () => {
    const json = join(dir, 'r.json');
    const html = join(dir, 'r.html');
    const md = join(dir, 'r.md');
    const r = await run(['audit', `${site.origin}/good`, '--lighthouse', 'off', '--json', json, '--html', html, '--markdown', md]);
    expect(r.code, r.stderr).toBe(0);
    expect(r.stdout).toContain('Overall');
    const result = JSON.parse(await readFile(json, 'utf8')) as { findings: unknown[]; url: string };
    expect(result.url).toBe(`${site.origin}/good`);
    expect(result.findings.length).toBeGreaterThan(20);
    expect(await readFile(html, 'utf8')).toContain('<!doctype html>');
    expect(await readFile(md, 'utf8')).toContain('# ');
  });

  it('prints JSON to stdout and saves history', async () => {
    const r = await run(['audit', `${site.origin}/good`, '--lighthouse', 'off', '-c', 'seo', '-f', 'json']);
    expect(r.code).toBe(0);
    const parsed = JSON.parse(r.stdout) as { id: string; categories: string[] };
    expect(parsed.categories).toEqual(['seo']);
    const history = await run(['history', '--json']);
    expect(history.stdout).toContain(parsed.id);
    const report = await run(['report', parsed.id, '-f', 'markdown']);
    expect(report.code).toBe(0);
  });

  it('exits 1 when thresholds fail', async () => {
    const r = await run(['audit', `${site.origin}/bad`, '--lighthouse', 'off', '--fail-on', 'high', '--no-history']);
    expect(r.code).toBe(1);
    const s = await run(['audit', `${site.origin}/good`, '--lighthouse', 'off', '--min-score', '101', '--no-history']);
    expect(s.code).not.toBe(0);
  });

  it('exits 2 on usage errors and blocks private targets with --public-only', async () => {
    expect((await run(['audit', 'ftp://x'])).code).toBe(2);
    expect((await run(['audit', `${site.origin}/good`, '--categories', 'nope'])).code).toBe(2);
    const blocked = await run(['audit', `${site.origin}/good`, '--public-only', '--no-history']);
    expect(blocked.code).toBe(2);
    expect(blocked.stderr).toMatch(/not allowed/i);
    const loopback = await run(['audit', 'http://127.0.0.1:8080/', '--public-only', '--no-history']);
    expect(loopback.code).toBe(2);
    expect(loopback.stderr).toMatch(/block|private|loopback/i);
  });

  it('exits 3 when the target cannot be audited', async () => {
    const r = await run(['audit', 'http://127.0.0.1:1/', '--lighthouse', 'off', '--no-history', '--timeout', '3000']);
    expect(r.code).toBe(3);
  });

  it('lists rules and creates a config file', async () => {
    const rules = await run(['rules', '--json']);
    const list = JSON.parse(rules.stdout) as { id: string }[];
    expect(list.length).toBeGreaterThan(50);
    expect(list.map((r) => r.id)).toContain('security/hsts');
    const cfgDir = await mkdtemp(join(tmpdir(), 'osa-init-'));
    try {
      const child = await new Promise<number | null>((done) => spawn(process.execPath, [CLI, 'init'], { cwd: cfgDir }).on('close', done));
      expect(child).toBe(0);
      const cfg = JSON.parse(await readFile(join(cfgDir, 'opensite-audit.config.json'), 'utf8')) as Record<string, unknown>;
      expect(cfg).toHaveProperty('categories');
    } finally {
      await rm(cfgDir, { recursive: true, force: true });
    }
  });

  it('rejects an invalid config file with exit 2', async () => {
    const bad = join(dir, 'bad.json');
    await writeFile(bad, JSON.stringify({ timeoutMs: -5 }));
    expect((await run(['audit', `${site.origin}/good`, '--config', bad])).code).toBe(2);
  });
});
