import { defineRule, ev, evidenceList, fail, info, pass, warn } from '../../rule.js';
import { errorMessage } from '../../errors.js';
import { header } from '../../net/http.js';
import { snippet, toAbsolute } from '../../page.js';
import { mainHeader, sameSite } from '../shared.js';

const GOOGLE = 'https://developers.google.com/search/docs';

export const statusRule = defineRule({
  id: 'seo/http-status',
  category: 'seo',
  title: 'Page returns a successful status',
  description: 'Search engines do not index pages that return 4xx or 5xx status codes.',
  severity: 'critical',
  recommendation: 'Make sure the URL returns HTTP 200. Fix server errors or update links that point to missing pages.',
  references: [`${GOOGLE}/crawling-indexing/http-network-errors`],
  run(ctx) {
    const status = ctx.page.response.status;
    if (status >= 200 && status < 300) return pass(`HTTP ${status}.`);
    return fail(`The page returned HTTP ${status}.`, { severity: status >= 500 ? 'critical' : 'high' });
  },
});

export const titleRule = defineRule({
  id: 'seo/title',
  category: 'seo',
  title: 'Descriptive page title',
  description: 'The <title> is the headline shown in search results and browser tabs.',
  severity: 'high',
  recommendation: 'Write a unique, descriptive title of roughly 10–60 characters for every page.',
  references: [`${GOOGLE}/appearance/title-link`],
  run(ctx) {
    const titles = ctx.page.$('head > title, title');
    const title = titles.first().text().trim();
    if (!title) return fail('The page has no <title> or it is empty.');
    const evidence = [ev('Title', title), ev('Length', title.length)];
    if (title.length < 10) return warn(`The title is very short (${title.length} characters).`, { evidence, severity: 'medium' });
    if (title.length > 60) return warn(`The title is ${title.length} characters and may be truncated in search results.`, { evidence, severity: 'low' });
    return pass(`Title is ${title.length} characters.`, { evidence });
  },
});

export const descriptionRule = defineRule({
  id: 'seo/meta-description',
  category: 'seo',
  title: 'Meta description',
  description: 'Search engines often use the meta description as the result snippet. A good one improves click-through rate.',
  severity: 'medium',
  recommendation: 'Add `<meta name="description" content="…">` summarising the page in roughly 50–160 characters.',
  references: [`${GOOGLE}/appearance/snippet`],
  run(ctx) {
    const content = ctx.page.$('meta[name="description" i]').attr('content')?.trim();
    if (!content) return fail('No meta description is present.');
    const evidence = [ev('Description', content), ev('Length', content.length)];
    if (content.length < 50) return warn(`The description is short (${content.length} characters).`, { evidence, severity: 'low' });
    if (content.length > 160) return warn(`The description is ${content.length} characters and may be truncated.`, { evidence, severity: 'low' });
    return pass(`Meta description is ${content.length} characters.`, { evidence });
  },
});

export const viewportRule = defineRule({
  id: 'seo/viewport',
  category: 'seo',
  title: 'Mobile viewport is configured',
  description: 'Without a viewport meta tag, mobile browsers render the page at desktop width, and search engines treat it as not mobile-friendly.',
  severity: 'high',
  recommendation: 'Add `<meta name="viewport" content="width=device-width, initial-scale=1">`.',
  references: ['https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/meta/name/viewport'],
  run(ctx) {
    const content = ctx.page.$('meta[name="viewport" i]').attr('content');
    if (!content) return fail('No viewport meta tag.');
    if (!/width\s*=\s*device-width/i.test(content)) return warn('The viewport does not use width=device-width.', { evidence: [ev('Viewport', content)] });
    return pass('Viewport is set to device width.', { evidence: [ev('Viewport', content)] });
  },
});

export const charsetRule = defineRule({
  id: 'seo/charset',
  category: 'seo',
  title: 'Character encoding is declared',
  description: 'Declaring the encoding early prevents garbled text and re-parsing.',
  severity: 'low',
  recommendation: 'Send `Content-Type: text/html; charset=utf-8` and put `<meta charset="utf-8">` in the first 1024 bytes of the document.',
  references: ['https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/meta#charset'],
  run(ctx) {
    const fromHeader = /charset=/i.test(mainHeader(ctx, 'content-type') ?? '');
    const fromMeta = ctx.page.$('meta[charset], meta[http-equiv="Content-Type" i]').length > 0;
    if (fromHeader || fromMeta) return pass(`Encoding declared via ${[fromHeader && 'Content-Type header', fromMeta && 'meta tag'].filter(Boolean).join(' and ')}.`);
    return fail('No character encoding is declared.');
  },
});

export const h1Rule = defineRule({
  id: 'seo/h1',
  category: 'seo',
  title: 'Single, descriptive H1',
  description: 'The main heading tells users and search engines what the page is about.',
  severity: 'medium',
  recommendation: 'Use exactly one <h1> that describes the page\'s main topic.',
  references: [`${GOOGLE}/fundamentals/seo-starter-guide`],
  run(ctx) {
    const h1s = ctx.page.$('h1').toArray().map((el) => ctx.page.$(el).text().replace(/\s+/g, ' ').trim());
    if (h1s.length === 0) return fail('The page has no <h1> heading (in the server-rendered HTML).');
    if (h1s.some((t) => !t)) return fail('An <h1> heading is empty.', { evidence: evidenceList('H1', h1s.map((t) => t || '(empty)')) });
    if (h1s.length > 1) return warn(`The page has ${h1s.length} <h1> headings.`, { severity: 'low', evidence: evidenceList('H1', h1s) });
    return pass('Exactly one <h1>.', { evidence: [ev('H1', h1s[0])] });
  },
});

export const robotsMetaRule = defineRule({
  id: 'seo/indexability',
  category: 'seo',
  title: 'Page can be indexed',
  description: 'A `noindex` directive in a robots meta tag or X-Robots-Tag header removes the page from search results.',
  severity: 'high',
  recommendation: 'Remove `noindex` if the page should appear in search results. Keep it only on pages you intentionally hide.',
  references: [`${GOOGLE}/crawling-indexing/block-indexing`],
  run(ctx) {
    const meta = ctx.page.$('meta[name="robots" i], meta[name="googlebot" i]').toArray().map((el) => ctx.page.$(el).attr('content') ?? '');
    const headerValue = mainHeader(ctx, 'x-robots-tag');
    const all = [...meta, headerValue ?? ''].join(',').toLowerCase();
    const evidence = [...meta.map((m) => ev('Meta robots', m)), ...(headerValue ? [ev('X-Robots-Tag', headerValue)] : [])];
    if (/noindex|(^|[\s,])none([\s,]|$)/.test(all)) return fail('The page is marked noindex.', { evidence });
    if (/nofollow/.test(all)) return warn('The page is marked nofollow: search engines will not follow its links.', { evidence, severity: 'low' });
    return pass('No noindex directive.', { evidence });
  },
});

export const canonicalRule = defineRule({
  id: 'seo/canonical',
  category: 'seo',
  title: 'Valid canonical URL',
  description: 'A canonical link tells search engines which URL is the preferred version of duplicate or similar pages.',
  severity: 'medium',
  recommendation: 'Add a single `<link rel="canonical" href="https://…">` with an absolute URL that returns HTTP 200 without redirecting.',
  references: [`${GOOGLE}/crawling-indexing/consolidate-duplicate-urls`],
  source: 'network',
  async run(ctx) {
    const { $ } = ctx.page;
    const tags = $('link[rel~="canonical" i]');
    if (tags.length === 0) return warn('No canonical link is declared.', { severity: 'low' });
    if (tags.length > 1) return fail(`${tags.length} canonical links are declared; search engines may ignore all of them.`, {
      evidence: evidenceList('Tag', tags.toArray().map((el) => snippet($.html(el)))),
    });
    const href = tags.attr('href')?.trim() ?? '';
    if (!/^https?:\/\//i.test(href)) {
      return warn('The canonical URL is relative; absolute URLs are recommended.', { evidence: [ev('href', href)], severity: 'low' });
    }
    const canonical = toAbsolute(href, ctx.page.finalUrl);
    if (!canonical) return fail('The canonical URL is invalid.', { evidence: [ev('href', href)] });
    if (!sameSite(new URL(canonical), ctx.page.finalUrl)) {
      return warn('The canonical URL points to a different host.', { evidence: [ev('Canonical', canonical)], severity: 'medium' });
    }
    if (canonical === ctx.page.finalUrl.href) return pass('The canonical URL is self-referencing.', { evidence: [ev('Canonical', canonical)] });
    try {
      const res = await ctx.http.fetch(canonical, { followRedirects: false, readBody: false });
      const evidence = [ev('Canonical', canonical), ev('Status', res.status), ev('Location', header(res, 'location'))];
      if (res.status >= 300 && res.status < 400) return fail('The canonical URL redirects; it should point to the final URL.', { evidence });
      if (res.status !== 200) return fail(`The canonical URL returns HTTP ${res.status}.`, { evidence });
      return pass('The canonical URL points to another page that returns 200.', { evidence });
    } catch (error) {
      return { status: 'error', message: `Could not fetch canonical URL: ${errorMessage(error)}`, evidence: [ev('Canonical', canonical)] };
    }
  },
});

const OG_REQUIRED = ['og:title', 'og:type', 'og:image', 'og:url'];

export const openGraphRule = defineRule({
  id: 'seo/open-graph',
  category: 'seo',
  title: 'Open Graph metadata',
  description: 'Open Graph tags control how links to the page look when shared on social networks and messaging apps.',
  severity: 'low',
  recommendation: 'Add og:title, og:type, og:image (absolute URL, ~1200×630) and og:url, plus og:description and twitter:card.',
  references: ['https://ogp.me/'],
  source: 'network',
  async run(ctx) {
    const { $ } = ctx.page;
    const values = new Map<string, string>();
    $('meta[property^="og:" i], meta[name^="og:" i], meta[name^="twitter:" i]').each((_, el) => {
      const key = ($(el).attr('property') ?? $(el).attr('name') ?? '').toLowerCase();
      const content = $(el).attr('content')?.trim();
      if (key && content && !values.has(key)) values.set(key, content);
    });
    const evidence = [...values.entries()].slice(0, 12).map(([k, v]) => ev(k, v));
    const missing = OG_REQUIRED.filter((k) => !values.has(k));
    if (missing.length === OG_REQUIRED.length) return fail('No Open Graph tags found.', { evidence });
    if (missing.length) return warn(`Missing Open Graph properties: ${missing.join(', ')}.`, { evidence });
    const image = values.get('og:image')!;
    if (!/^https?:\/\//i.test(image)) return fail('og:image must be an absolute URL.', { evidence });
    try {
      const res = await ctx.http.fetch(image, { method: 'HEAD' });
      if (res.status >= 400) return fail(`og:image returns HTTP ${res.status}.`, { evidence });
      const type = header(res, 'content-type');
      if (type && !type.startsWith('image/')) return warn(`og:image has content type "${type}".`, { evidence });
    } catch (error) {
      return warn(`og:image could not be fetched: ${errorMessage(error)}.`, { evidence });
    }
    if (!values.has('twitter:card')) return warn('Open Graph is complete, but twitter:card is missing.', { evidence, severity: 'info' });
    return pass('Required Open Graph properties are present and og:image is reachable.', { evidence });
  },
});

export const hreflangRule = defineRule({
  id: 'seo/hreflang',
  category: 'seo',
  title: 'Valid hreflang annotations',
  description: 'hreflang links tell search engines about translated versions of a page. Invalid codes or relative URLs are ignored.',
  severity: 'low',
  recommendation: 'Use valid language(-region) codes such as en, en-GB or x-default, and absolute URLs.',
  references: [`${GOOGLE}/specialty/international/localized-versions`],
  run(ctx) {
    const { $ } = ctx.page;
    const links = $('link[rel~="alternate" i][hreflang]').toArray();
    if (links.length === 0) return info('No hreflang annotations (only needed for multilingual sites).');
    const bad: string[] = [];
    for (const el of links) {
      const lang = $(el).attr('hreflang') ?? '';
      const href = $(el).attr('href') ?? '';
      if (!/^(x-default|[a-z]{2,3}(-[a-z]{4})?(-([a-z]{2}|\d{3}))?)$/i.test(lang)) bad.push(`Invalid code "${lang}"`);
      if (!/^https?:\/\//i.test(href)) bad.push(`Relative URL for ${lang}: ${href}`);
    }
    if (bad.length === 0) return pass(`${links.length} hreflang annotation(s) look valid.`);
    return fail(`${bad.length} hreflang problem(s).`, { evidence: evidenceList('Problem', bad) });
  },
});

const GENERIC_LINK_TEXT = new Set(['click here', 'here', 'read more', 'more', 'learn more', 'link', 'this', 'go', 'start', 'continue']);

export const linkTextRule = defineRule({
  id: 'seo/link-text',
  category: 'seo',
  title: 'Descriptive link text',
  description: 'Link text like "click here" gives search engines and screen-reader users no context about the destination.',
  severity: 'low',
  recommendation: 'Describe the destination in the link text, e.g. "Read the pricing guide" instead of "Read more".',
  references: [`${GOOGLE}/crawling-indexing/links-crawlable#anchor-text-placement`],
  run(ctx) {
    const generic = ctx.page.links.filter((l) => GENERIC_LINK_TEXT.has(l.text.toLowerCase().replace(/[.…»→]+$/, '').trim()));
    if (ctx.page.links.length === 0) return info('The page has no links.');
    if (generic.length === 0) return pass(`None of ${ctx.page.links.length} link(s) use generic text.`);
    return warn(`${generic.length} link(s) use generic text.`, { evidence: evidenceList('Link', generic.map((l) => `"${l.text}" → ${l.href}`)) });
  },
});
