import { load } from 'cheerio';
import { defineRule, ev, evidenceList, fail, info, pass, skip, warn } from '../../rule.js';
import { BlockedDestinationError, errorMessage, LimitExceededError } from '../../errors.js';
import { getRobots, getText, mapLimit } from '../shared.js';

export const robotsTxtRule = defineRule({
  id: 'seo/robots-txt',
  category: 'seo',
  title: 'robots.txt is valid and allows crawling',
  description: 'robots.txt tells crawlers which paths they may fetch. A `Disallow: /` for all user agents blocks the whole site from search engines.',
  severity: 'high',
  recommendation: 'Serve /robots.txt as text/plain. Only disallow paths that should not be crawled, and list your sitemap with a `Sitemap:` line.',
  references: ['https://developers.google.com/search/docs/crawling-indexing/robots/intro', 'https://www.rfc-editor.org/rfc/rfc9309'],
  source: 'network',
  async run(ctx) {
    const robots = await getRobots(ctx);
    const { resource } = robots;
    if (resource.error) return { status: 'error', message: `Could not fetch robots.txt: ${resource.error}` };
    const evidence = [ev('URL', resource.url), ev('Status', resource.status)];
    if (resource.status === 404 || resource.status === 410) {
      return warn('No robots.txt found. Crawlers will assume everything is allowed.', { evidence, severity: 'low' });
    }
    if (resource.status === null || resource.status >= 400) return fail(`robots.txt returns HTTP ${resource.status}; some crawlers treat 5xx as "disallow all".`, { evidence });
    if (robots.groups.length === 0 && robots.sitemaps.length === 0) {
      return warn('robots.txt is empty or not in robots.txt format (it may be an HTML page).', { evidence, severity: 'low' });
    }
    if (robots.disallowAll) return fail('robots.txt disallows the entire site for all user agents.', { evidence });
    return pass(`robots.txt has ${robots.groups.length} user-agent group(s) and ${robots.sitemaps.length} sitemap reference(s).`, { evidence });
  },
});

export interface SitemapParse {
  kind: 'urlset' | 'sitemapindex' | null;
  urls: string[];
}

export function parseSitemap(xml: string): SitemapParse {
  const $ = load(xml, { xml: true });
  if ($('urlset').length) return { kind: 'urlset', urls: $('urlset > url > loc').toArray().map((el) => $(el).text().trim()) };
  if ($('sitemapindex').length) return { kind: 'sitemapindex', urls: $('sitemapindex > sitemap > loc').toArray().map((el) => $(el).text().trim()) };
  return { kind: null, urls: [] };
}

export const sitemapRule = defineRule({
  id: 'seo/sitemap',
  category: 'seo',
  title: 'XML sitemap',
  description: 'A sitemap helps search engines discover all your pages, especially new or poorly linked ones.',
  severity: 'medium',
  recommendation: 'Publish /sitemap.xml (or a sitemap index) with absolute URLs and reference it from robots.txt.',
  references: ['https://developers.google.com/search/docs/crawling-indexing/sitemaps/overview', 'https://www.sitemaps.org/protocol.html'],
  source: 'network',
  async run(ctx) {
    const robots = await getRobots(ctx);
    const declared = robots.sitemaps[0];
    const url = declared ?? new URL('/sitemap.xml', ctx.page.finalUrl).href;
    let res;
    try {
      res = await getText(ctx, new URL(url, ctx.page.finalUrl).href, 10 * 1024 * 1024);
    } catch (error) {
      return { status: 'error', message: `Could not fetch sitemap: ${errorMessage(error)}` };
    }
    if (res.error) return { status: 'error', message: `Could not fetch sitemap ${url}: ${res.error}` };
    const evidence = [ev('URL', url), ev('Source', declared ? 'robots.txt' : 'default location'), ev('Status', res.status)];
    if (res.status !== 200 || !res.body) return fail(`No sitemap found at ${url} (HTTP ${res.status}).`, { evidence });
    const parsed = parseSitemap(res.body);
    if (!parsed.kind) return fail('The sitemap is not a valid <urlset> or <sitemapindex> XML document.', { evidence });
    const relative = parsed.urls.filter((u) => !/^https?:\/\//i.test(u));
    evidence.push(ev('Type', parsed.kind), ev('Entries', parsed.urls.length));
    if (parsed.urls.length === 0) return warn('The sitemap contains no URLs.', { evidence });
    if (relative.length) return fail(`${relative.length} sitemap entries are not absolute URLs.`, { evidence: [...evidence, ...evidenceList('Entry', relative)] });
    if (!declared) return warn(`Sitemap found with ${parsed.urls.length} entries, but it is not referenced in robots.txt.`, { evidence, severity: 'low' });
    return pass(`Sitemap ${parsed.kind} with ${parsed.urls.length} entries, referenced from robots.txt.`, { evidence });
  },
});

export const brokenLinksRule = defineRule({
  id: 'seo/broken-links',
  category: 'seo',
  title: 'No broken links',
  description: 'Links to missing pages frustrate users and waste crawl budget.',
  severity: 'medium',
  recommendation: 'Update or remove links that return 4xx/5xx, or add redirects for moved pages.',
  references: ['https://developers.google.com/search/docs/crawling-indexing/links-crawlable'],
  source: 'network',
  async run(ctx) {
    const limit = ctx.options.maxLinks;
    if (limit === 0) return skip('Link checking is disabled (maxLinks = 0).');
    const origin = ctx.page.finalUrl.origin;
    const unique = [...new Set(ctx.page.links.map((l) => l.absoluteUrl).filter((u): u is string => Boolean(u && /^https?:/.test(u))).map((u) => u.split('#')[0]!))];
    if (unique.length === 0) return info('The page has no HTTP(S) links to check.');
    // Internal links first: they are the ones the site owner controls.
    const ordered = [...unique.filter((u) => u.startsWith(origin)), ...unique.filter((u) => !u.startsWith(origin))];
    const selected = ordered.slice(0, limit);
    const broken: string[] = [];
    const unreachable: string[] = [];
    let blocked = 0;
    await mapLimit(selected, 6, async (url) => {
      try {
        let res = await ctx.http.fetch(url, { method: 'HEAD' });
        // Many servers mishandle HEAD; retry with a small GET before judging.
        if ([403, 405, 501].includes(res.status) || res.status >= 500) res = await ctx.http.fetch(url, { maxBodyBytes: 64 * 1024 });
        if (res.status >= 400 && res.status !== 429) broken.push(`${res.status} ${url}`);
      } catch (error) {
        if (error instanceof BlockedDestinationError) blocked++;
        else if (error instanceof LimitExceededError) unreachable.push(`${url} (not checked: ${error.message})`);
        else unreachable.push(`${url} (${errorMessage(error)})`);
      }
    });
    const scope = `${selected.length} of ${unique.length} unique link(s) checked${blocked ? `, ${blocked} skipped by network policy` : ''}`;
    if (broken.length) {
      return fail(`${broken.length} broken link(s) found (${scope}).`, { evidence: [...evidenceList('Broken', broken), ...evidenceList('Unreachable', unreachable, 5)] });
    }
    if (unreachable.length) return warn(`${unreachable.length} link(s) could not be reached (${scope}).`, { evidence: evidenceList('Unreachable', unreachable), severity: 'low' });
    return pass(`No broken links (${scope}).`);
  },
});
