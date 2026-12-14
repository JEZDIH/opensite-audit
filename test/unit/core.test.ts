import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { evaluateThresholds } from '../../src/cli/thresholds.js';
import { loadConfigFile, parseConfig, resolveOptions } from '../../src/core/config.js';
import { parseCargoLock, parseGoSum, parsePackageLock, parseRequirements, scanDependencies } from '../../src/core/deps/osv.js';
import { ValidationError } from '../../src/core/errors.js';
import { overallScore, scoreCategory } from '../../src/core/scoring.js';
import type { AuditResult, Finding } from '../../src/core/types.js';
import { VERSION } from '../../src/core/version.js';
import { HistoryStore } from '../../src/history/store.js';
import { escapeHtml, escapeMarkdown, safeHref } from '../../src/report/escape.js';
import { renderHtmlReport } from '../../src/report/html.js';
import { renderMarkdown } from '../../src/report/markdown.js';
import { renderText } from '../../src/report/text.js';

const finding = (over: Partial<Finding>): Finding => ({
  id: 'security/x',
  ruleId: 'security/x',
  category: 'security',
  title: 'T',
  status: 'pass',
  severity: 'medium',
  message: 'm',
  description: 'd',
  recommendation: '',
  evidence: [],
  references: [],
  source: 'static',
  ...over,
});

const result = (findings: Finding[], over: Partial<AuditResult> = {}): AuditResult => {
  const scores = (['security', 'seo'] as const).map((c) => scoreCategory(c, findings, null));
  return {
    id: '11111111-2222-4333-8444-555555555555',
    schemaVersion: 1,
    toolVersion: VERSION,
    url: 'https://site.test/',
    startedAt: new Date().toISOString(),
    finishedAt: new Date().toISOString(),
    durationMs: 1234,
    categories: ['security', 'seo'],
    page: null,
    scores,
    overallScore: overallScore(scores),
    findings,
    vitals: null,
    notes: [],
    fatalError: null,
    ...over,
  };
};

describe('scoring', () => {
  it('weights by severity and ignores verdict-less findings', () => {
    const s = scoreCategory('security', [
      finding({ status: 'pass', severity: 'high' }),
      finding({ status: 'fail', severity: 'low' }),
      finding({ status: 'skipped', severity: 'critical' }),
      finding({ status: 'error', severity: 'critical' }),
      finding({ status: 'info', severity: 'high' }),
    ], null);
    expect(s.score).toBe(Math.round((15 / 18) * 100));
    expect(s.counts).toMatchObject({ pass: 1, fail: 1, skipped: 1, error: 1, info: 1 });
  });

  it('counts warnings as half and caps on critical failures', () => {
    expect(scoreCategory('security', [finding({ status: 'warn', severity: 'medium' })], null).score).toBe(50);
    const capped = scoreCategory('security', [...Array.from({ length: 20 }, () => finding({ status: 'pass', severity: 'high' })), finding({ status: 'fail', severity: 'critical' })], null);
    expect(capped.score).toBe(49);
  });

  it('returns null when nothing produced a verdict', () => {
    expect(scoreCategory('seo', [finding({ category: 'seo', status: 'skipped' })], null).score).toBeNull();
    expect(overallScore([{ category: 'seo', score: null, counts: {} as never, lighthouseScore: null }])).toBeNull();
  });
});

describe('thresholds', () => {
  it('fails on severity and minimum score', () => {
    const r = result([finding({ status: 'fail', severity: 'high' })]);
    expect(evaluateThresholds(r, 'high').passed).toBe(false);
    expect(evaluateThresholds(r, 'critical').passed).toBe(true);
    expect(evaluateThresholds(r, undefined, 100).passed).toBe(false);
    expect(evaluateThresholds(result([finding({ status: 'warn', severity: 'critical' })]), 'high').passed).toBe(true);
  });
});

describe('reports escape untrusted content', () => {
  const evil = finding({
    status: 'fail',
    title: '<script>alert(1)</script>',
    message: '"><img src=x onerror=alert(1)>',
    evidence: [{ label: 'Header', value: '</code><script>steal()</script>' }],
    references: ['javascript:alert(1)', 'https://ok.test/doc'],
  });
  it('HTML report contains no executable markup from findings', () => {
    const html = renderHtmlReport(result([evil], { url: 'https://site.test/<x>' }));
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('href="javascript:');
    expect(html).toContain('href="https://ok.test/doc"');
    expect(html).toContain("default-src 'none'");
  });

  it('text report strips terminal escape sequences', () => {
    const text = renderText(result([finding({ status: 'fail', title: 'bad\x1b[2Jtitle' })]), { color: false });
    expect(text).not.toContain('\x1b');
  });

  it('markdown escapes table/HTML characters', () => {
    expect(renderMarkdown(result([evil]))).not.toContain('<script>');
    expect(escapeMarkdown('a|b<c>')).toBe('a\\|b\\<c\\>');
    expect(escapeHtml(`<a href="x">'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&#39;&lt;/a&gt;');
    expect(safeHref('data:text/html,x')).toBe('#');
  });
});

describe('config', () => {
  let dir: string | null = null;
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = null;
  });

  it('validates and merges layers', () => {
    const cfg = parseConfig({ categories: ['seo'], rules: { 'seo/title': 'off' }, thresholds: { failOn: 'high' } }, 'x');
    const options = resolveOptions(cfg, { maxLinks: 3 });
    expect(options).toMatchObject({ categories: ['seo'], maxLinks: 3, rules: { 'seo/title': 'off' } });
    expect(() => parseConfig({ categories: ['nope'] }, 'x')).toThrow(ValidationError);
    expect(() => parseConfig({ unknownKey: 1 }, 'x')).toThrow(/unknownKey|Unrecognized/);
    expect(() => parseConfig({ rules: { 'Bad Id': 'off' } }, 'x')).toThrow(ValidationError);
  });

  it('loads JSON config files and reports bad JSON', async () => {
    dir = await mkdtemp(join(tmpdir(), 'osa-cfg-'));
    await writeFile(join(dir, 'opensite-audit.config.json'), JSON.stringify({ $schema: 'x', maxLinks: 7 }));
    expect((await loadConfigFile(undefined, dir))?.config.maxLinks).toBe(7);
    await writeFile(join(dir, 'broken.json'), '{nope');
    await expect(loadConfigFile('broken.json', dir)).rejects.toThrow(/not valid JSON/);
    await expect(loadConfigFile('missing.json', dir)).rejects.toThrow(ValidationError);
  });

  it('package.json version matches VERSION', async () => {
    const pkg = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string };
    expect(pkg.version).toBe(VERSION);
  });
});

describe('history store', () => {
  let dir: string;
  afterEach(async () => rm(dir, { recursive: true, force: true }));

  it('saves, lists, filters, prunes and deletes; rejects unsafe ids', async () => {
    dir = await mkdtemp(join(tmpdir(), 'osa-hist-'));
    const store = new HistoryStore(dir, 2);
    const ids = ['aaaaaaaa-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-000000000003'];
    for (const id of ids) await store.save(result([], { id, url: `https://site.test/${id.slice(-1)}` }));
    const list = await store.list();
    expect(list.total).toBe(2);
    expect(list.items[0]?.id).toBe(ids[2]);
    expect(await store.get(ids[0]!)).toBeNull();
    expect((await store.list({ url: 'site.test/2' })).items).toHaveLength(1);
    expect(await store.get('../../etc/passwd')).toBeNull();
    await expect(store.save(result([], { id: '../evil' }))).rejects.toThrow();
    expect(await store.delete(ids[2]!)).toBe(true);
    expect(await store.delete(ids[2]!)).toBe(false);
  });
});

describe('dependency scanning', () => {
  it('parses lockfiles', () => {
    const lock = parsePackageLock(JSON.stringify({ lockfileVersion: 3, packages: { '': { name: 'root' }, 'node_modules/a': { version: '1.0.0' }, 'node_modules/a/node_modules/@s/b': { version: '2.0.0' }, 'node_modules/l': { link: true } } }));
    expect(lock.map((p) => `${p.name}@${p.version}`)).toEqual(['a@1.0.0', '@s/b@2.0.0']);
    expect(parsePackageLock(JSON.stringify({ dependencies: { x: { version: '1.2.3', dependencies: { y: { version: '0.1.0' } } } } }))).toHaveLength(2);
    expect(parseRequirements('Django==4.2.1\nrequests>=2\nflask[async] == 2.0.0 ; python_version>"3"\n# c')).toEqual([
      { name: 'django', version: '4.2.1', ecosystem: 'PyPI', source: 'requirements.txt' },
      { name: 'flask', version: '2.0.0', ecosystem: 'PyPI', source: 'requirements.txt' },
    ]);
    expect(parseCargoLock('[[package]]\nname = "serde"\nversion = "1.0.0"\nsource = "registry+https://x"\n\n[[package]]\nname = "local"\nversion = "0.1.0"\n')).toHaveLength(1);
    expect(parseGoSum('golang.org/x/net v0.1.0 h1:abc\ngolang.org/x/net v0.1.0/go.mod h1:def')).toEqual([{ name: 'golang.org/x/net', version: '0.1.0', ecosystem: 'Go', source: 'go.sum' }]);
  });

  it('queries OSV and maps severities and fixed versions (mocked network)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'osa-deps-'));
    try {
      await writeFile(join(dir, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: { 'node_modules/lodash': { version: '4.17.15' }, 'node_modules/safe': { version: '1.0.0' } } }));
      const calls: string[] = [];
      const fakeFetch = async (url: string) => {
        calls.push(url);
        if (url.endsWith('/querybatch')) return { ok: true, status: 200, json: async () => ({ results: [{ vulns: [{ id: 'GHSA-test' }] }, {}] }) };
        return {
          ok: true,
          status: 200,
          json: async () => ({
            id: 'GHSA-test',
            summary: 'Prototype pollution',
            aliases: ['CVE-2020-0001'],
            database_specific: { severity: 'HIGH' },
            affected: [{ package: { name: 'lodash', ecosystem: 'npm' }, ranges: [{ events: [{ introduced: '0' }, { fixed: '4.17.19' }] }] }],
          }),
        };
      };
      const report = await scanDependencies(dir, fakeFetch);
      expect(report.packageCount).toBe(2);
      expect(report.vulnerabilities).toEqual([
        expect.objectContaining({ id: 'GHSA-test', package: 'lodash', severity: 'high', fixedVersions: ['4.17.19'], aliases: ['CVE-2020-0001'] }),
      ]);
      expect(calls).toHaveLength(2);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('rejects non-directories', async () => {
    await expect(scanDependencies(join(tmpdir(), 'definitely-missing-osa-dir'))).rejects.toThrow(ValidationError);
  });
});
