import { defineRule, ev, evidenceList, fail, info, pass, skip, warn } from '../../rule.js';
import { errorMessage } from '../../errors.js';
import { header } from '../../net/http.js';
import { snippet, toAbsolute } from '../../page.js';
import { getText, isHttps } from '../shared.js';

export const mixedContentRule = defineRule({
  id: 'security/mixed-content',
  category: 'security',
  title: 'No mixed content',
  description: 'HTTPS pages that load resources over HTTP expose them to tampering. Browsers block active mixed content (scripts, styles, frames) and upgrade or warn on passive content (images, media).',
  severity: 'high',
  recommendation: 'Load every resource over HTTPS (or protocol-relative to the page). Add `Content-Security-Policy: upgrade-insecure-requests` as a safety net.',
  references: ['https://developer.mozilla.org/en-US/docs/Web/Security/Mixed_content'],
  run(ctx) {
    if (!isHttps(ctx)) return skip('Not applicable: the page itself is served over HTTP.');
    const { $ } = ctx.page;
    const active: string[] = [];
    const passive: string[] = [];
    const base = ctx.page.finalUrl;
    const check = (selector: string, attr: string, bucket: string[]) => {
      $(selector).each((_, el) => {
        const abs = toAbsolute($(el).attr(attr), base);
        if (abs?.startsWith('http:')) bucket.push(`${snippet($.html(el))}`);
      });
    };
    check('script[src]', 'src', active);
    check('link[rel~="stylesheet" i][href]', 'href', active);
    check('iframe[src], frame[src]', 'src', active);
    check('object[data]', 'data', active);
    check('embed[src]', 'src', active);
    check('img[src]', 'src', passive);
    check('audio[src], video[src], source[src], track[src]', 'src', passive);
    check('video[poster]', 'poster', passive);
    if (active.length) {
      return fail(`${active.length} active resource(s) loaded over HTTP will be blocked by browsers${passive.length ? `, plus ${passive.length} passive` : ''}.`, {
        evidence: evidenceList('Element', [...active, ...passive]),
      });
    }
    if (passive.length) return fail(`${passive.length} image/media resource(s) are loaded over HTTP.`, { severity: 'medium', evidence: evidenceList('Element', passive) });
    return pass('No HTTP resources referenced from this HTTPS page.');
  },
});

export const insecureFormsRule = defineRule({
  id: 'security/insecure-forms',
  category: 'security',
  title: 'Forms submit over HTTPS',
  description: 'Forms that post to HTTP, or password fields on HTTP pages, send user input in cleartext.',
  severity: 'high',
  recommendation: 'Make every form action an HTTPS URL and serve pages with password fields only over HTTPS.',
  references: ['https://developer.mozilla.org/en-US/docs/Web/Security/Insecure_passwords'],
  run(ctx) {
    const { $ } = ctx.page;
    const forms = $('form');
    const passwordOnHttp = !isHttps(ctx) && $('input[type="password" i]').length > 0;
    const insecure: string[] = [];
    forms.each((_, el) => {
      const action = toAbsolute($(el).attr('action') ?? '', ctx.page.finalUrl);
      if (action?.startsWith('http:') && isHttps(ctx)) insecure.push(snippet($.html(el)));
    });
    if (passwordOnHttp) return fail('A password field is served on an HTTP page.', { severity: 'critical' });
    if (insecure.length) return fail(`${insecure.length} form(s) submit to an HTTP URL.`, { evidence: evidenceList('Form', insecure) });
    if (forms.length === 0) return info('The page contains no forms.');
    return pass(`${forms.length} form(s) submit over a secure channel.`);
  },
});

export const sriRule = defineRule({
  id: 'security/subresource-integrity',
  category: 'security',
  title: 'Third-party scripts use Subresource Integrity',
  description: 'If a CDN or third party serving your scripts is compromised, the attacker controls your page. SRI hashes make the browser refuse modified files.',
  severity: 'low',
  recommendation: 'Add `integrity="sha384-…"` and `crossorigin="anonymous"` to cross-origin <script> and <link rel="stylesheet"> tags that load versioned, immutable files.',
  references: ['https://developer.mozilla.org/en-US/docs/Web/Security/Subresource_Integrity'],
  run(ctx) {
    const origin = ctx.page.finalUrl.origin;
    const items = [
      ...ctx.page.scripts.filter((s) => s.absoluteUrl).map((s) => ({ url: s.absoluteUrl!, integrity: s.integrity })),
      ...ctx.page.stylesheets.filter((s) => s.absoluteUrl).map((s) => ({ url: s.absoluteUrl!, integrity: s.integrity })),
    ].filter((i) => new URL(i.url).origin !== origin);
    if (items.length === 0) return info('No cross-origin scripts or stylesheets are referenced.');
    const missing = items.filter((i) => !i.integrity).map((i) => i.url);
    if (missing.length === 0) return pass(`All ${items.length} cross-origin script/stylesheet(s) use SRI.`);
    return warn(`${missing.length} of ${items.length} cross-origin script/stylesheet(s) have no integrity attribute. (Not every third-party file can use SRI — e.g. analytics loaders that change over time.)`, {
      evidence: evidenceList('URL', missing),
    });
  },
});

export const CORS_PROBE_ORIGIN = 'https://cors-probe.opensite-audit.invalid';

export const corsRule = defineRule({
  id: 'security/cors',
  category: 'security',
  title: 'CORS does not trust arbitrary origins',
  description: 'If the server reflects any Origin in Access-Control-Allow-Origin (especially with credentials), any website can read responses on behalf of logged-in users.',
  severity: 'high',
  recommendation: 'Only return Access-Control-Allow-Origin for an explicit allow-list of trusted origins. Never reflect the Origin header or allow `null` together with credentials.',
  references: ['https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS', 'https://portswigger.net/web-security/cors'],
  async run(ctx) {
    try {
      // A single ordinary GET with an Origin header; no state-changing requests are made.
      const res = await ctx.http.fetch(ctx.page.finalUrl.href, { followRedirects: false, readBody: false, headers: { origin: CORS_PROBE_ORIGIN } });
      const acao = header(res, 'access-control-allow-origin');
      const acac = header(res, 'access-control-allow-credentials');
      const evidence = [ev('Sent Origin', CORS_PROBE_ORIGIN), ev('Access-Control-Allow-Origin', acao), ev('Access-Control-Allow-Credentials', acac)];
      if (!acao) return pass('The page does not return CORS headers for an untrusted origin.', { evidence });
      const credentials = acac?.trim().toLowerCase() === 'true';
      if (acao.trim() === CORS_PROBE_ORIGIN) {
        return fail(`The server reflects arbitrary origins${credentials ? ' and allows credentials' : ''}.`, { severity: credentials ? 'high' : 'medium', evidence });
      }
      if (acao.trim() === 'null') return fail('Access-Control-Allow-Origin is "null", which sandboxed iframes and local files can match.', { severity: credentials ? 'high' : 'medium', evidence });
      if (acao.trim() === '*') {
        return warn('Access-Control-Allow-Origin is "*". This is fine for public, non-personalised content only.', { severity: 'low', evidence });
      }
      return pass(`CORS is restricted to ${acao}.`, { evidence });
    } catch (error) {
      return { status: 'error', message: `CORS probe failed: ${errorMessage(error)}` };
    }
  },
});

export const securityTxtRule = defineRule({
  id: 'security/security-txt',
  category: 'security',
  title: 'security.txt is published',
  description: 'A /.well-known/security.txt file (RFC 9116) tells security researchers how to report vulnerabilities to you.',
  severity: 'low',
  recommendation: 'Publish /.well-known/security.txt with at least `Contact:` and `Expires:` fields. See https://securitytxt.org/.',
  references: ['https://www.rfc-editor.org/rfc/rfc9116', 'https://securitytxt.org/'],
  async run(ctx) {
    const url = new URL('/.well-known/security.txt', ctx.page.finalUrl).href;
    const res = await getText(ctx, url, 64 * 1024);
    if (res.error) return { status: 'error', message: `Could not fetch security.txt: ${res.error}` };
    const body = res.body ?? '';
    if (res.status !== 200 || /^\s*<(!doctype|html)/i.test(body)) return fail(`No security.txt found (HTTP ${res.status}).`, { evidence: [ev('URL', url)] });
    const hasContact = /^contact:\s*\S+/im.test(body);
    const expires = /^expires:\s*(.+)$/im.exec(body)?.[1];
    if (!hasContact) return fail('security.txt exists but has no Contact field.', { evidence: [ev('URL', url)] });
    if (!expires) return warn('security.txt has no Expires field (required by RFC 9116).', { evidence: [ev('URL', url)] });
    if (new Date(expires).getTime() < Date.now()) return warn(`security.txt expired on ${expires.trim()}.`, { evidence: [ev('URL', url)] });
    return pass('security.txt is published with Contact and Expires.', { evidence: [ev('URL', url)] });
  },
});
