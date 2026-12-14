import { describe, expect, it } from 'vitest';
import { analyzeScriptSrc, effectiveSources, parseCsp } from '../../src/core/checks/security/csp.js';
import { cookieIssues, parseSetCookie } from '../../src/core/checks/security/cookies.js';
import { parseRobots } from '../../src/core/checks/shared.js';
import { parseSitemap } from '../../src/core/checks/seo/crawl.js';
import { analyzeJsonLd } from '../../src/core/checks/seo/structured-data.js';
import { contrastRatio, isLargeText, parseColor, parseInlineStyle } from '../../src/core/checks/accessibility/contrast.js';
import { cacheLifetime, looksUnminified } from '../../src/core/checks/performance/static.js';

describe('CSP', () => {
  it('parses directives and falls back to default-src', () => {
    const p = parseCsp("default-src 'self'; img-src * data:; SCRIPT-SRC 'self' https://cdn.test");
    expect(p.get('script-src')).toEqual(["'self'", 'https://cdn.test']);
    expect(effectiveSources(p, 'object-src')).toEqual(["'self'"]);
  });

  it('flags unsafe-inline without nonce, unsafe-eval and wildcards', () => {
    const issues = analyzeScriptSrc(parseCsp("script-src 'self' 'unsafe-inline' 'unsafe-eval' https:"));
    expect(issues.map((i) => i.message).join(' ')).toMatch(/unsafe-inline.*unsafe-eval.*broad/s);
  });

  it('accepts unsafe-inline when a nonce is present (ignored by CSP2+ browsers)', () => {
    expect(analyzeScriptSrc(parseCsp("script-src 'nonce-abc' 'unsafe-inline' 'strict-dynamic'"))).toEqual([]);
  });

  it('reports a missing script-src/default-src', () => {
    expect(analyzeScriptSrc(parseCsp("frame-ancestors 'self'"))[0]?.message).toMatch(/No script-src/);
  });
});

describe('cookies', () => {
  it('parses attributes', () => {
    const c = parseSetCookie('__Host-id=1; Path=/; Secure; HttpOnly; SameSite=Strict');
    expect(c).toMatchObject({ name: '__Host-id', secure: true, httpOnly: true, sameSite: 'strict', path: '/' });
  });

  it('detects insecure session cookies', () => {
    const issues = cookieIssues(parseSetCookie('sessionid=abc; Path=/'), true);
    expect(issues).toEqual(expect.arrayContaining(['missing Secure', expect.stringMatching(/HttpOnly/), expect.stringMatching(/SameSite/)]));
  });

  it('validates cookie prefixes and SameSite=None', () => {
    expect(cookieIssues(parseSetCookie('__Host-x=1; Secure; Domain=a.test; Path=/; SameSite=Lax; HttpOnly'), true).join()).toMatch(/__Host-/);
    expect(cookieIssues(parseSetCookie('x=1; SameSite=None'), false).join()).toMatch(/requires Secure/);
  });
});

describe('robots.txt', () => {
  it('parses groups and sitemaps', () => {
    const r = parseRobots('# c\nUser-agent: Googlebot\nUser-agent: Bingbot\nDisallow: /x\n\nUser-agent: *\nAllow: /\nDisallow: /tmp\nSitemap: https://a.test/s.xml');
    expect(r.groups).toHaveLength(2);
    expect(r.groups[0]?.agents).toEqual(['googlebot', 'bingbot']);
    expect(r.sitemaps).toEqual(['https://a.test/s.xml']);
    expect(r.disallowAll).toBe(false);
  });

  it('detects disallow-all for every agent', () => {
    expect(parseRobots('User-agent: *\nDisallow: /').disallowAll).toBe(true);
    expect(parseRobots('User-agent: *\nDisallow:').disallowAll).toBe(false);
  });
});

describe('sitemap', () => {
  it('parses urlsets and indexes', () => {
    expect(parseSitemap('<urlset><url><loc> https://a.test/ </loc></url></urlset>')).toEqual({ kind: 'urlset', urls: ['https://a.test/'] });
    expect(parseSitemap('<sitemapindex><sitemap><loc>https://a.test/1.xml</loc></sitemap></sitemapindex>').kind).toBe('sitemapindex');
    expect(parseSitemap('<html><body>nope</body></html>').kind).toBeNull();
  });
});

describe('JSON-LD', () => {
  it('reports syntax errors, missing context and required properties', () => {
    const report = analyzeJsonLd(['{"@type":"Product"}', '{"@context":"https://schema.org","@graph":[{"@type":"Article","headline":"x"},{"@type":"Event","name":"e"}]}', '{bad']);
    expect(report.parseErrors).toHaveLength(1);
    expect(report.problems.join('\n')).toMatch(/missing @context/);
    expect(report.problems.join('\n')).toMatch(/Product: missing name/);
    expect(report.problems.join('\n')).toMatch(/Event: missing startDate, location/);
    expect(report.types).toEqual(['Product', 'Article', 'Event']);
  });
});

describe('contrast', () => {
  it('parses colours', () => {
    expect(parseColor('#fff')).toEqual([255, 255, 255, 1]);
    expect(parseColor('rgb(0 0 0 / 50%)')).toEqual([0, 0, 0, 0.5]);
    expect(parseColor('navy')).toEqual([0, 0, 128, 1]);
    expect(parseColor('var(--x)')).toBeNull();
  });

  it('computes WCAG ratios', () => {
    expect(contrastRatio([0, 0, 0, 1], [255, 255, 255, 1])).toBeCloseTo(21, 1);
    expect(contrastRatio([153, 153, 153, 1], [255, 255, 255, 1])).toBeCloseTo(2.85, 1);
    expect(contrastRatio([118, 118, 118, 1], [255, 255, 255, 1])).toBeGreaterThanOrEqual(4.5);
  });

  it('detects large text', () => {
    expect(isLargeText(parseInlineStyle('font-size: 24px'))).toBe(true);
    expect(isLargeText(parseInlineStyle('font-size: 19px; font-weight: bold'))).toBe(true);
    expect(isLargeText(parseInlineStyle('font-size: 16px'))).toBe(false);
  });
});

describe('performance helpers', () => {
  it('computes cache lifetime', () => {
    expect(cacheLifetime({ cacheControl: 'public, max-age=600', expires: null })).toBe(600);
    expect(cacheLifetime({ cacheControl: 'no-store', expires: null })).toBe(0);
    expect(cacheLifetime({ cacheControl: null, expires: null })).toBeNull();
    expect(cacheLifetime({ cacheControl: null, expires: new Date(Date.now() + 3600_000).toUTCString() })).toBeGreaterThan(3500);
  });

  it('detects unminified code heuristically', () => {
    const pretty = Array.from({ length: 200 }, (_, i) => `function f${i}() {\n  return ${i};\n}`).join('\n');
    expect(looksUnminified(pretty)).toBe(true);
    expect(looksUnminified('var a=1;'.repeat(1000))).toBe(false);
  });
});
