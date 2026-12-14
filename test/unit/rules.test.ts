import { describe, expect, it } from 'vitest';
import * as a11y from '../../src/core/checks/accessibility/rules.js';
import * as headers from '../../src/core/checks/security/headers.js';
import { cookieRule } from '../../src/core/checks/security/cookies.js';
import { mixedContentRule, insecureFormsRule, sriRule } from '../../src/core/checks/security/content.js';
import * as perf from '../../src/core/checks/performance/static.js';
import * as seo from '../../src/core/checks/seo/page.js';
import { structuredDataRule } from '../../src/core/checks/seo/structured-data.js';
import { BUILTIN_RULES } from '../../src/core/checks/index.js';
import { page, runRule } from '../helpers.js';

describe('rule registry', () => {
  it('has unique, well-formed ids', () => {
    const ids = BUILTIN_RULES.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const rule of BUILTIN_RULES) {
      expect(rule.id.startsWith(`${rule.category}/`)).toBe(true);
      expect(rule.description.length).toBeGreaterThan(20);
      expect(rule.recommendation.length).toBeGreaterThan(10);
      expect(rule.references.length).toBeGreaterThan(0);
    }
  });
});

describe('security header rules', () => {
  it('HSTS: pass, weak, missing, not applicable on http', async () => {
    expect((await runRule(headers.hstsRule, page(''), { 'strict-transport-security': 'max-age=63072000; includeSubDomains; preload' })).status).toBe('pass');
    expect((await runRule(headers.hstsRule, page(''), { 'strict-transport-security': 'max-age=300' })).status).toBe('warn');
    expect((await runRule(headers.hstsRule, page(''))).status).toBe('fail');
    expect((await runRule(headers.hstsRule, page(''), {}, 'http://site.test/')).status).toBe('skipped');
  });

  it('CSP presence and quality', async () => {
    expect((await runRule(headers.cspPresentRule, page(''))).status).toBe('fail');
    expect((await runRule(headers.cspPresentRule, page(''), { 'content-security-policy-report-only': "default-src 'self'" })).status).toBe('warn');
    const strict = { 'content-security-policy': "default-src 'self'; object-src 'none'; base-uri 'none'" };
    expect((await runRule(headers.cspScriptRule, page(''), strict)).status).toBe('pass');
    expect((await runRule(headers.cspObjectRule, page(''), strict)).status).toBe('pass');
    const weak = { 'content-security-policy': "script-src 'self' 'unsafe-inline'" };
    const outcome = await runRule(headers.cspScriptRule, page(''), weak);
    expect(outcome.status).toBe('fail');
    expect(outcome.severity).toBe('high');
    expect((await runRule(headers.cspObjectRule, page(''), weak)).status).toBe('fail');
  });

  it('clickjacking accepts frame-ancestors or X-Frame-Options', async () => {
    expect((await runRule(headers.clickjackingRule, page(''), { 'x-frame-options': 'DENY' })).status).toBe('pass');
    expect((await runRule(headers.clickjackingRule, page(''), { 'content-security-policy': "frame-ancestors 'none'" })).status).toBe('pass');
    expect((await runRule(headers.clickjackingRule, page(''), { 'content-security-policy': 'frame-ancestors *' })).status).toBe('fail');
    expect((await runRule(headers.clickjackingRule, page(''), { 'x-frame-options': 'ALLOW-FROM https://a.test' })).status).toBe('fail');
  });

  it('server disclosure and legacy XSS header', async () => {
    const out = await runRule(headers.disclosureRule, page(''), { server: 'nginx/1.18.0', 'x-powered-by': 'Express' });
    expect(out.status).toBe('fail');
    expect(out.evidence).toHaveLength(2);
    expect((await runRule(headers.disclosureRule, page(''), { server: 'cloudflare' })).status).toBe('pass');
    expect((await runRule(headers.xssProtectionRule, page(''), { 'x-xss-protection': '1; mode=block' })).status).toBe('fail');
    expect((await runRule(headers.xssProtectionRule, page(''), { 'x-xss-protection': '0' })).status).toBe('pass');
  });

  it('referrer policy, nosniff and permissions policy', async () => {
    expect((await runRule(headers.referrerPolicyRule, page(''), { 'referrer-policy': 'no-referrer, unsafe-url' })).status).toBe('fail');
    expect((await runRule(headers.referrerPolicyRule, page(''), { 'referrer-policy': 'strict-origin-when-cross-origin' })).status).toBe('pass');
    expect((await runRule(headers.nosniffRule, page(''), { 'x-content-type-options': 'nosniff' })).status).toBe('pass');
    expect((await runRule(headers.permissionsPolicyRule, page(''))).status).toBe('fail');
  });

  it('cookies', async () => {
    expect((await runRule(cookieRule, page(''))).status).toBe('info');
    expect((await runRule(cookieRule, page(''), { 'set-cookie': ['sid=1; Path=/'] })).status).toBe('fail');
    expect((await runRule(cookieRule, page(''), { 'set-cookie': ['__Host-sid=1; Path=/; Secure; HttpOnly; SameSite=Lax'] })).status).toBe('pass');
  });
});

describe('content security rules', () => {
  it('mixed content distinguishes active and passive', async () => {
    const active = await runRule(mixedContentRule, page('<script src="http://cdn.test/a.js"></script><img src="http://cdn.test/i.png">'));
    expect(active).toMatchObject({ status: 'fail' });
    expect(active.severity).toBeUndefined(); // rule default (high)
    const passive = await runRule(mixedContentRule, page('<img src="http://cdn.test/i.png">'));
    expect(passive).toMatchObject({ status: 'fail', severity: 'medium' });
    expect((await runRule(mixedContentRule, page('<img src="//cdn.test/i.png"><img src="/x.png">'))).status).toBe('pass');
  });

  it('insecure forms', async () => {
    expect((await runRule(insecureFormsRule, page('<form action="http://a.test/login"></form>'))).status).toBe('fail');
    expect((await runRule(insecureFormsRule, page('<input type="password">'), {}, 'http://site.test/')).severity).toBe('critical');
    expect((await runRule(insecureFormsRule, page('<form action="/x"></form>'))).status).toBe('pass');
  });

  it('SRI only considers cross-origin resources', async () => {
    expect((await runRule(sriRule, page('<script src="/a.js"></script>'))).status).toBe('info');
    expect((await runRule(sriRule, page('<script src="https://cdn.other/a.js"></script>'))).status).toBe('warn');
    expect((await runRule(sriRule, page('<script src="https://cdn.other/a.js" integrity="sha384-x"></script>'))).status).toBe('pass');
  });
});

describe('performance rules', () => {
  it('render-blocking resources', async () => {
    const blocking = page('', '<script src="/a.js"></script><script src="/b.js"></script><script src="/c.js"></script>');
    expect((await runRule(perf.renderBlockingRule, blocking)).status).toBe('fail');
    const ok = page('', '<script src="/a.js" defer></script><script type="module" src="/m.js"></script><link rel="stylesheet" href="/s.css">');
    expect((await runRule(perf.renderBlockingRule, ok)).status).toBe('pass');
  });

  it('image dimensions and lazy loading', async () => {
    expect((await runRule(perf.imageDimensionsRule, page('<img src="a.png">'))).status).toBe('fail');
    expect((await runRule(perf.imageDimensionsRule, page('<img src="a.png" width="1" height="1">'))).status).toBe('pass');
    const many = page(Array.from({ length: 6 }, (_, i) => `<img src="${i}.png" width="1" height="1">`).join(''));
    expect((await runRule(perf.lazyLoadingRule, many)).status).toBe('warn');
  });

  it('compression rule uses the response encoding', async () => {
    const big = page('x'.repeat(5000));
    expect((await runRule(perf.compressionRule, big)).status).toBe('fail');
    expect((await runRule(perf.compressionRule, big, { 'content-encoding': 'br' })).status).toBe('pass');
  });
});

describe('SEO rules', () => {
  it('title, description, h1, viewport', async () => {
    expect((await runRule(seo.titleRule, '<html><head></head><body></body></html>')).status).toBe('fail');
    expect((await runRule(seo.descriptionRule, page(''))).status).toBe('fail');
    expect((await runRule(seo.h1Rule, page('<h1>One</h1><h1>Two</h1>'))).status).toBe('warn');
    expect((await runRule(seo.h1Rule, page('<h1>One</h1>'))).status).toBe('pass');
    expect((await runRule(seo.viewportRule, page('', '<meta name="viewport" content="width=device-width, initial-scale=1">'))).status).toBe('pass');
  });

  it('indexability detects noindex in meta and header', async () => {
    expect((await runRule(seo.robotsMetaRule, page('', '<meta name="robots" content="noindex, follow">'))).status).toBe('fail');
    expect((await runRule(seo.robotsMetaRule, page(''), { 'x-robots-tag': 'none' })).status).toBe('fail');
    expect((await runRule(seo.robotsMetaRule, page(''))).status).toBe('pass');
  });

  it('structured data and hreflang', async () => {
    expect((await runRule(structuredDataRule, page('<script type="application/ld+json">{oops</script>'))).status).toBe('fail');
    expect((await runRule(structuredDataRule, page(''))).status).toBe('info');
    expect((await runRule(seo.hreflangRule, page('', '<link rel="alternate" hreflang="en-GB" href="https://a.test/en"><link rel="alternate" hreflang="english" href="/x">'))).status).toBe('fail');
  });

  it('generic link text', async () => {
    expect((await runRule(seo.linkTextRule, page('<a href="/a">Read more…</a>'))).status).toBe('warn');
  });
});

describe('accessibility rules', () => {
  it('image alt', async () => {
    expect((await runRule(a11y.imageAltRule, page('<img src="a.png">'))).status).toBe('fail');
    expect((await runRule(a11y.imageAltRule, page('<img src="a.png" alt=""><img src="b.png" role="presentation"><img src="c.png" aria-hidden="true">'))).status).toBe('pass');
    expect((await runRule(a11y.imageAltRule, page('<svg role="img"></svg>'))).status).toBe('fail');
  });

  it('form labels by for/id, wrapping label, aria-label; placeholder-only warns', async () => {
    const ok = page('<label for="a">Name</label><input id="a"><label>Email <input type="email"></label><input aria-label="Search"><span id="l">Phone</span><input aria-labelledby="l">');
    expect((await runRule(a11y.formLabelsRule, ok)).status).toBe('pass');
    expect((await runRule(a11y.formLabelsRule, page('<input type="text">'))).status).toBe('fail');
    expect((await runRule(a11y.formLabelsRule, page('<input type="text" placeholder="Email">'))).status).toBe('warn');
    expect((await runRule(a11y.formLabelsRule, page('<input type="hidden"><input type="submit">'))).status).toBe('info');
  });

  it('button and link names', async () => {
    expect((await runRule(a11y.buttonNameRule, page('<button><svg></svg></button>'))).status).toBe('fail');
    expect((await runRule(a11y.buttonNameRule, page('<button><span aria-hidden="true">×</span></button>'))).status).toBe('fail');
    expect((await runRule(a11y.buttonNameRule, page('<button aria-label="Close">×</button><input type="submit">'))).status).toBe('pass');
    expect((await runRule(a11y.linkNameRule, page('<a href="/"><img src="logo.png" alt="Home"></a>'))).status).toBe('pass');
    expect((await runRule(a11y.linkNameRule, page('<a href="/"><img src="logo.png"></a>'))).status).toBe('fail');
  });

  it('ARIA roles, attributes and references', async () => {
    expect((await runRule(a11y.ariaRolesRule, page('<div role="buton"></div>'))).status).toBe('fail');
    expect((await runRule(a11y.ariaRolesRule, page('<div role="widget"></div>'))).status).toBe('fail');
    expect((await runRule(a11y.ariaRolesRule, page('<nav role="navigation"></nav><div role="doc-toc"></div>'))).status).toBe('pass');
    const bad = await runRule(a11y.ariaAttributesRule, page('<div aria-hiden="true"></div><div aria-expanded="yes"></div><div aria-labelledby="nope"></div>'));
    expect(bad.status).toBe('fail');
    expect(bad.evidence?.map((e) => e.value).join('\n')).toMatch(/aria-hiden[\s\S]*aria-expanded[\s\S]*nope/);
  });

  it('keyboard access, tabindex, aria-hidden focus', async () => {
    expect((await runRule(a11y.keyboardHandlersRule, page('<div onclick="x()">Go</div>'))).status).toBe('fail');
    expect((await runRule(a11y.keyboardHandlersRule, page('<div onclick="x()" role="button" tabindex="0">Go</div>'))).status).toBe('pass');
    expect((await runRule(a11y.tabindexRule, page('<span tabindex="2"></span>'))).status).toBe('fail');
    expect((await runRule(a11y.ariaHiddenFocusRule, page('<div aria-hidden="true"><a href="/x">x</a></div>'))).status).toBe('fail');
    expect((await runRule(a11y.ariaHiddenFocusRule, page('<div aria-hidden="true"><a href="/x" tabindex="-1">x</a></div>'))).status).toBe('pass');
  });

  it('heading order, lang, zoom, frames, autoplay', async () => {
    expect((await runRule(a11y.headingOrderRule, page('<h1>a</h1><h3>b</h3>'))).status).toBe('fail');
    expect((await runRule(a11y.htmlLangRule, '<html><body></body></html>')).status).toBe('fail');
    expect((await runRule(a11y.viewportZoomRule, page('', '<meta name="viewport" content="width=device-width, maximum-scale=1">'))).status).toBe('fail');
    expect((await runRule(a11y.iframeTitleRule, page('<iframe src="/x"></iframe>'))).status).toBe('fail');
    expect((await runRule(a11y.autoplayRule, page('<video autoplay muted></video>'))).status).toBe('pass');
  });

  it('static contrast check evaluates inline style pairs and otherwise reports not performed', async () => {
    expect((await runRule(a11y.colorContrastRule, page('<p style="color:#aaa;background-color:#fff">x</p>'))).status).toBe('fail');
    expect((await runRule(a11y.colorContrastRule, page('<p style="color:#000;background-color:#fff">x</p>'))).status).toBe('skipped');
  });

  it('bypass blocks', async () => {
    expect((await runRule(a11y.bypassBlocksRule, page('<a href="#main">Skip to content</a><main id="main"></main>'))).status).toBe('pass');
    expect((await runRule(a11y.bypassBlocksRule, page('<div></div>'))).status).toBe('fail');
  });
});
