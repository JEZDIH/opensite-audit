import { defineRule, ev, evidenceList, fail, info, pass, skip, warn } from '../../rule.js';
import { formatBytes, getTls, isHttps, mainHeader, sampleAssets } from '../shared.js';
import type { AssetSample } from '../shared.js';

export const responseTimeRule = defineRule({
  id: 'performance/response-time',
  category: 'performance',
  title: 'Fast document response',
  description: 'Time to download the HTML document (including redirects) measured from the auditing machine. A slow document delays everything else on the page.',
  severity: 'medium',
  recommendation: 'Cache rendered pages (CDN or server cache), reduce server-side work and database queries, and avoid redirect chains.',
  references: ['https://web.dev/articles/ttfb'],
  source: 'network',
  run(ctx) {
    const ms = ctx.page.response.timeMs;
    const redirects = ctx.page.response.redirectChain.length;
    const evidence = [ev('Response time', `${ms} ms`), ev('Redirects', redirects)];
    const note = ' Measured from the auditing machine; network distance affects this value.';
    if (ms <= 800) return pass(`Document downloaded in ${ms} ms.${note}`, { evidence });
    if (ms <= 1800) return warn(`Document took ${ms} ms to download.${note}`, { evidence });
    return fail(`Document took ${ms} ms to download.${note}`, { evidence });
  },
});

export const redirectChainRule = defineRule({
  id: 'performance/redirects',
  category: 'performance',
  title: 'Minimal redirects',
  description: 'Each redirect adds a full network round trip before the page can start loading.',
  severity: 'low',
  recommendation: 'Link directly to the final URL and collapse redirect chains into a single hop.',
  references: ['https://developer.chrome.com/docs/lighthouse/performance/redirects'],
  source: 'network',
  run(ctx) {
    const chain = ctx.page.response.redirectChain;
    if (chain.length <= 1) return pass(chain.length === 0 ? 'No redirects.' : 'One redirect before the final URL.', { evidence: evidenceList('Hop', chain) });
    return fail(`${chain.length} redirects before reaching the final URL.`, { evidence: evidenceList('Hop', [...chain, ctx.page.finalUrl.href]) });
  },
});

export const compressionRule = defineRule({
  id: 'performance/compression',
  category: 'performance',
  title: 'Text compression (HTML)',
  description: 'Compressing HTML with gzip or Brotli typically reduces transfer size by 60–80%.',
  severity: 'medium',
  recommendation: 'Enable Brotli (preferred) or gzip compression for text/html, CSS, JavaScript, JSON and SVG at the server or CDN.',
  references: ['https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Compression'],
  source: 'network',
  run(ctx) {
    const size = ctx.page.response.body?.length ?? 0;
    const encoding = mainHeader(ctx, 'content-encoding');
    const evidence = [ev('Content-Encoding', encoding), ev('HTML size', formatBytes(size))];
    if (size < 1024) return skip('Document is smaller than 1 KB; compression is irrelevant.', { evidence });
    if (encoding && /br|gzip|deflate|zstd/i.test(encoding)) {
      const transfer = ctx.page.response.transferBytes;
      return pass(`HTML is served with ${encoding} compression${transfer ? ` (${formatBytes(transfer)} transferred)` : ''}.`, { evidence });
    }
    return fail(`HTML (${formatBytes(size)}) is served uncompressed.`, { evidence });
  },
});

export const assetCompressionRule = defineRule({
  id: 'performance/asset-compression',
  category: 'performance',
  title: 'Text compression (scripts and styles)',
  description: 'Uncompressed JavaScript and CSS waste bandwidth and delay rendering.',
  severity: 'medium',
  recommendation: 'Enable Brotli or gzip for application/javascript and text/css responses.',
  references: ['https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Compression'],
  source: 'network',
  async run(ctx) {
    const assets = (await sampleAssets(ctx)).filter((a) => a.kind !== 'image' && a.status === 200 && (a.bytes ?? 0) > 1024);
    if (assets.length === 0) return skip('No external scripts or stylesheets larger than 1 KB were sampled.');
    const uncompressed = assets.filter((a) => !a.contentEncoding || !/br|gzip|deflate|zstd/i.test(a.contentEncoding));
    if (uncompressed.length === 0) return pass(`All ${assets.length} sampled script/stylesheet(s) are compressed.`);
    return fail(`${uncompressed.length} of ${assets.length} sampled script/stylesheet(s) are served uncompressed.`, {
      evidence: evidenceList('Asset', uncompressed.map((a) => `${a.url} (${formatBytes(a.bytes ?? 0)})`)),
    });
  },
});

/** Returns cache lifetime in seconds from Cache-Control / Expires, or null when not cacheable. */
export function cacheLifetime(asset: Pick<AssetSample, 'cacheControl' | 'expires'>): number | null {
  const cc = asset.cacheControl?.toLowerCase() ?? '';
  if (/no-store|no-cache/.test(cc)) return 0;
  const maxAge = /(?:s-maxage|max-age)\s*=\s*(\d+)/.exec(cc)?.[1];
  if (maxAge) return Number(maxAge);
  if (asset.expires) {
    const t = Date.parse(asset.expires);
    if (!Number.isNaN(t)) return Math.max(0, Math.round((t - Date.now()) / 1000));
  }
  return null;
}

export const cachingRule = defineRule({
  id: 'performance/caching',
  category: 'performance',
  title: 'Static assets are cacheable',
  description: 'Long cache lifetimes let repeat visitors load scripts, styles and images from the browser cache instead of the network.',
  severity: 'medium',
  recommendation: 'Serve fingerprinted static files (e.g. app.3f9c1.js) with `Cache-Control: public, max-age=31536000, immutable`.',
  references: ['https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Caching', 'https://web.dev/articles/http-cache'],
  source: 'network',
  async run(ctx) {
    const assets = (await sampleAssets(ctx)).filter((a) => a.status === 200);
    if (assets.length === 0) return skip('No static assets could be sampled.');
    const weekSeconds = 7 * 24 * 3600;
    const short = assets.filter((a) => {
      const life = cacheLifetime(a);
      return life === null || life < weekSeconds;
    });
    if (short.length === 0) return pass(`All ${assets.length} sampled asset(s) are cacheable for at least 7 days.`);
    const evidence = evidenceList(
      'Asset',
      short.map((a) => `${a.url} — ${a.cacheControl ? `Cache-Control: ${a.cacheControl}` : 'no Cache-Control'}`),
    );
    const ratio = short.length / assets.length;
    return ratio > 0.5
      ? fail(`${short.length} of ${assets.length} sampled asset(s) have no or a short (< 7 days) cache lifetime.`, { evidence })
      : warn(`${short.length} of ${assets.length} sampled asset(s) have no or a short (< 7 days) cache lifetime.`, { evidence });
  },
});

/** Heuristic: minified code has long lines and little indentation whitespace. */
export function looksUnminified(code: string): boolean {
  if (code.length < 2048) return false;
  const lines = code.split('\n');
  const avgLine = code.length / lines.length;
  const indented = lines.filter((l) => /^\s{2,}\S/.test(l)).length / lines.length;
  return avgLine < 100 && indented > 0.3;
}

export const minificationRule = defineRule({
  id: 'performance/minification',
  category: 'performance',
  title: 'Scripts and styles are minified',
  description: 'Minification removes whitespace and comments, typically shrinking JavaScript and CSS by 20–50% before compression.',
  severity: 'low',
  recommendation: 'Enable minification in your build tool (Vite, webpack, esbuild, Lightning CSS...) for production builds.',
  references: ['https://developer.chrome.com/docs/lighthouse/performance/unminified-javascript'],
  source: 'network',
  async run(ctx) {
    const assets = (await sampleAssets(ctx)).filter((a) => a.kind !== 'image' && a.body);
    if (assets.length === 0) return skip('No script or stylesheet bodies were sampled.');
    const unminified = assets.filter((a) => looksUnminified(a.body!));
    if (unminified.length === 0) return pass(`${assets.length} sampled script/stylesheet(s) appear minified.`);
    return warn(`${unminified.length} of ${assets.length} sampled file(s) appear unminified (heuristic based on line length and indentation).`, {
      evidence: evidenceList('Asset', unminified.map((a) => `${a.url} (${formatBytes(a.bytes ?? 0)})`)),
    });
  },
});

export const renderBlockingRule = defineRule({
  id: 'performance/render-blocking',
  category: 'performance',
  title: 'Few render-blocking resources',
  description: 'Synchronous scripts and stylesheets in <head> block the first paint until they are downloaded and executed.',
  severity: 'medium',
  recommendation: 'Add `defer` (or `type="module"`) to scripts, inline critical CSS, and load non-critical CSS with a media query or preload pattern.',
  references: ['https://developer.chrome.com/docs/lighthouse/performance/render-blocking-resources'],
  run(ctx) {
    const scripts = ctx.page.scripts.filter((s) => s.src && s.inHead && !s.async && !s.defer && !s.module).map((s) => s.absoluteUrl ?? s.src!);
    const styles = ctx.page.stylesheets
      .filter((s) => s.inHead && (!s.media || /^(all|screen)$/i.test(s.media.trim())))
      .map((s) => s.absoluteUrl ?? s.href);
    const evidence = [...evidenceList('Script', scripts), ...evidenceList('Stylesheet', styles)];
    if (scripts.length === 0 && styles.length <= 2) {
      return pass(`No synchronous scripts in <head>; ${styles.length} blocking stylesheet(s).`, { evidence });
    }
    if (scripts.length >= 3 || styles.length > 4) {
      return fail(`${scripts.length} synchronous script(s) and ${styles.length} stylesheet(s) block rendering.`, { evidence });
    }
    return warn(`${scripts.length} synchronous script(s) and ${styles.length} stylesheet(s) block rendering.`, { evidence });
  },
});

export const domSizeRule = defineRule({
  id: 'performance/dom-size',
  category: 'performance',
  title: 'Reasonable DOM size',
  description: 'Large DOMs increase memory use, style calculation and layout cost, slowing interactions.',
  severity: 'low',
  recommendation: 'Paginate or virtualise long lists, remove hidden markup, and avoid deeply nested wrapper elements.',
  references: ['https://developer.chrome.com/docs/lighthouse/performance/dom-size'],
  run(ctx) {
    const count = ctx.page.$('*').length;
    const evidence = [ev('Elements in server HTML', count)];
    const note = ' (Counted in the server-rendered HTML; client-side rendering may add more.)';
    if (count <= 1500) return pass(`${count} elements.${note}`, { evidence });
    if (count <= 3000) return warn(`${count} elements.${note}`, { evidence });
    return fail(`${count} elements.${note}`, { evidence });
  },
});

export const imageDimensionsRule = defineRule({
  id: 'performance/image-dimensions',
  category: 'performance',
  title: 'Images have explicit dimensions',
  description: 'Images without width and height attributes cause layout shifts (CLS) when they load.',
  severity: 'medium',
  recommendation: 'Add width and height attributes matching the intrinsic aspect ratio (CSS can still resize them), or use CSS aspect-ratio.',
  references: ['https://web.dev/articles/optimize-cls#images-without-dimensions'],
  run(ctx) {
    const images = ctx.page.images.filter((i) => i.src && !/^data:/.test(i.src));
    if (images.length === 0) return info('The page has no <img> elements.');
    const missing = images.filter((i) => !i.width || !i.height);
    if (missing.length === 0) return pass(`All ${images.length} image(s) declare width and height.`);
    const result = `${missing.length} of ${images.length} image(s) lack width/height attributes (CSS sizing is not visible to this static check).`;
    return missing.length / images.length > 0.3
      ? fail(result, { evidence: evidenceList('Image', missing.map((i) => i.html)) })
      : warn(result, { evidence: evidenceList('Image', missing.map((i) => i.html)) });
  },
});

export const lazyLoadingRule = defineRule({
  id: 'performance/image-lazy-loading',
  category: 'performance',
  title: 'Offscreen images are lazy-loaded',
  description: 'Native lazy-loading defers images below the fold until the user scrolls near them, saving bandwidth on initial load.',
  severity: 'low',
  recommendation: 'Add `loading="lazy"` to images that are not visible in the first viewport (but never to the LCP/hero image).',
  references: ['https://web.dev/articles/browser-level-image-lazy-loading'],
  run(ctx) {
    const images = ctx.page.images.filter((i) => i.src);
    if (images.length <= 3) return info(`Only ${images.length} image(s); lazy-loading is unlikely to matter.`);
    // The first three images are treated as potentially above the fold.
    const candidates = images.slice(3);
    const eager = candidates.filter((i) => i.loading?.toLowerCase() !== 'lazy');
    if (eager.length === 0) return pass(`All ${candidates.length} likely-offscreen image(s) use loading="lazy".`);
    return warn(`${eager.length} of ${candidates.length} image(s) after the first three are not lazy-loaded.`, {
      evidence: evidenceList('Image', eager.map((i) => i.html)),
    });
  },
});

export const imageWeightRule = defineRule({
  id: 'performance/image-size',
  category: 'performance',
  title: 'Images are reasonably sized',
  description: 'Large images are the most common cause of slow page loads and high Largest Contentful Paint.',
  severity: 'medium',
  recommendation: 'Resize images to their displayed size, compress them, serve responsive `srcset` variants and prefer AVIF/WebP.',
  references: ['https://web.dev/articles/fast#optimize_your_images'],
  source: 'network',
  async run(ctx) {
    const images = (await sampleAssets(ctx)).filter((a) => a.kind === 'image' && a.status === 200);
    if (images.length === 0) return skip('No images were sampled.');
    const known = images.filter((i) => i.transferBytes !== null);
    if (known.length === 0) return skip('Image sizes are unknown: the server sent no Content-Length.');
    const heavy = known.filter((i) => i.transferBytes! > 300 * 1024);
    if (heavy.length === 0) return pass(`All ${known.length} sampled image(s) with known sizes are under 300 KB.`);
    return fail(`${heavy.length} sampled image(s) are larger than 300 KB.`, {
      evidence: evidenceList('Image', heavy.map((i) => `${i.url} (${formatBytes(i.transferBytes!)})`)),
    });
  },
});

export const imageFormatRule = defineRule({
  id: 'performance/image-formats',
  category: 'performance',
  title: 'Modern image formats',
  description: 'AVIF and WebP are typically 25–50% smaller than JPEG/PNG at the same quality.',
  severity: 'low',
  recommendation: 'Serve AVIF or WebP, using <picture> with a JPEG/PNG fallback if you need to support very old browsers.',
  references: ['https://web.dev/articles/serve-images-webp'],
  source: 'network',
  async run(ctx) {
    const images = (await sampleAssets(ctx)).filter((a) => a.kind === 'image' && a.status === 200 && a.contentType);
    if (images.length === 0) return skip('No image content types could be determined.');
    const inPicture = new Set(ctx.page.images.filter((i) => i.inPicture || i.hasSrcset).map((i) => i.absoluteUrl));
    const legacy = images.filter((i) => /image\/(jpeg|png|gif|bmp)/i.test(i.contentType!) && !inPicture.has(i.url) && (i.transferBytes ?? Infinity) > 20 * 1024);
    if (legacy.length === 0) return pass(`${images.length} sampled image(s) use modern formats, are small, or have responsive alternatives.`);
    return warn(`${legacy.length} sampled image(s) over 20 KB use JPEG/PNG/GIF without a modern alternative.`, {
      evidence: evidenceList('Image', legacy.map((i) => `${i.url} (${i.contentType})`)),
    });
  },
});

export const http2Rule = defineRule({
  id: 'performance/http2',
  category: 'performance',
  title: 'HTTP/2 or newer',
  description: 'HTTP/2 multiplexes many requests over one connection, removing HTTP/1.1 head-of-line blocking.',
  severity: 'low',
  recommendation: 'Enable HTTP/2 (and ideally HTTP/3) in your server or CDN.',
  references: ['https://developer.mozilla.org/en-US/docs/Glossary/HTTP_2'],
  source: 'tls',
  async run(ctx) {
    if (!isHttps(ctx)) return skip('HTTP/2 negotiation is checked via TLS ALPN; the site is not on HTTPS.');
    const tls = await getTls(ctx);
    const alt = mainHeader(ctx, 'alt-svc');
    const evidence = [ev('ALPN', tls.alpnProtocol), ev('Alt-Svc', alt)];
    if (tls.alpnProtocol === 'h2') return pass(`HTTP/2 is supported${alt && /h3/.test(alt) ? ' and HTTP/3 is advertised' : ''}.`, { evidence });
    return fail('The server does not negotiate HTTP/2.', { evidence });
  },
});

export const inlineWeightRule = defineRule({
  id: 'performance/inline-code',
  category: 'performance',
  title: 'Limited inline script and style',
  description: 'Large inline scripts and styles cannot be cached separately and inflate every HTML response.',
  severity: 'low',
  recommendation: 'Move large inline code into external, cacheable files; keep only critical CSS inline.',
  references: ['https://web.dev/articles/extract-critical-css'],
  run(ctx) {
    const scriptBytes = ctx.page.scripts.reduce((sum, s) => sum + s.inlineBytes, 0);
    const styleBytes = ctx.page.$('style').toArray().reduce((sum, el) => sum + Buffer.byteLength(ctx.page.$(el).text()), 0);
    const total = scriptBytes + styleBytes;
    const evidence = [ev('Inline scripts', formatBytes(scriptBytes)), ev('Inline styles', formatBytes(styleBytes))];
    if (total <= 50 * 1024) return pass(`${formatBytes(total)} of inline script and style.`, { evidence });
    if (total <= 150 * 1024) return warn(`${formatBytes(total)} of inline script and style.`, { evidence });
    return fail(`${formatBytes(total)} of inline script and style.`, { evidence });
  },
});
