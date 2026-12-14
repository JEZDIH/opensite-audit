import { defineRule, ev, fail, info, pass, skip, warn } from '../../rule.js';
import { errorMessage } from '../../errors.js';
import { header } from '../../net/http.js';
import { isHttps, mainHeader } from '../shared.js';
import { analyzeScriptSrc, effectiveSources, parseCsp } from './csp.js';

const MDN = 'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers';

export const httpsRule = defineRule({
  id: 'security/https',
  category: 'security',
  title: 'Page is served over HTTPS',
  description: 'Without HTTPS, anyone on the network path can read or modify the page, steal cookies and inject content.',
  severity: 'critical',
  recommendation: 'Serve the site exclusively over HTTPS with a certificate from a trusted CA (e.g. Let\'s Encrypt) and redirect all HTTP traffic.',
  references: ['https://web.dev/articles/why-https-matters'],
  source: 'network',
  run(ctx) {
    return isHttps(ctx)
      ? pass('The final page URL uses HTTPS.', { evidence: [ev('Final URL', ctx.page.finalUrl.href)] })
      : fail('The final page URL uses plain HTTP.', { evidence: [ev('Final URL', ctx.page.finalUrl.href)] });
  },
});

export const httpRedirectRule = defineRule({
  id: 'security/http-redirect',
  category: 'security',
  title: 'HTTP redirects to HTTPS',
  description: 'Visitors who type the domain or follow old links arrive over HTTP. The server should immediately redirect them to HTTPS.',
  severity: 'high',
  recommendation: 'Configure a permanent (301 or 308) redirect from http:// to https:// for every path.',
  references: ['https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Redirections'],
  source: 'network',
  async run(ctx) {
    if (!isHttps(ctx)) return skip('Not applicable: the site is not served over HTTPS.');
    const httpUrl = new URL(ctx.page.finalUrl.href);
    httpUrl.protocol = 'http:';
    httpUrl.port = '';
    try {
      const res = await ctx.http.fetch(httpUrl.href, { followRedirects: false, readBody: false });
      const location = header(res, 'location');
      const evidence = [ev('Request', httpUrl.href), ev('Status', res.status), ev('Location', location)];
      if (res.status >= 300 && res.status < 400 && location && new URL(location, httpUrl).protocol === 'https:') {
        return res.status === 301 || res.status === 308
          ? pass(`HTTP responds with a permanent ${res.status} redirect to HTTPS.`, { evidence })
          : warn(`HTTP redirects to HTTPS with a temporary ${res.status} redirect.`, {
              severity: 'low',
              evidence,
              recommendation: 'Use a permanent 301 or 308 redirect so browsers and search engines remember the HTTPS URL.',
            });
      }
      return fail(`HTTP does not redirect to HTTPS (status ${res.status}).`, { evidence });
    } catch (error) {
      return info(`Plain HTTP is not reachable (${errorMessage(error)}). This is acceptable if port 80 is intentionally closed and HSTS is preloaded.`, {
        evidence: [ev('Request', httpUrl.href)],
      });
    }
  },
});

export const hstsRule = defineRule({
  id: 'security/hsts',
  category: 'security',
  title: 'Strict-Transport-Security (HSTS)',
  description: 'HSTS tells browsers to only ever connect over HTTPS, preventing SSL-stripping attacks on later visits.',
  severity: 'high',
  recommendation: 'Send `Strict-Transport-Security: max-age=31536000; includeSubDomains` on HTTPS responses (add `preload` once every subdomain supports HTTPS).',
  references: [`${MDN}/Strict-Transport-Security`, 'https://hstspreload.org/'],
  run(ctx) {
    if (!isHttps(ctx)) return skip('Not applicable: HSTS is only honoured on HTTPS responses.');
    const value = mainHeader(ctx, 'strict-transport-security');
    if (!value) return fail('The Strict-Transport-Security header is missing.');
    const maxAge = Number(/max-age\s*=\s*"?(\d+)"?/i.exec(value)?.[1] ?? NaN);
    const evidence = [ev('Header', value)];
    if (!Number.isFinite(maxAge)) return fail('HSTS header has no valid max-age directive.', { evidence });
    if (maxAge < 15_552_000) {
      return warn(`HSTS max-age is ${maxAge} seconds, below the recommended minimum of 180 days (15552000).`, { evidence, severity: 'medium' });
    }
    if (!/includesubdomains/i.test(value)) {
      return warn('HSTS is enabled but does not include subdomains.', {
        evidence,
        severity: 'low',
        recommendation: 'Add `includeSubDomains` once all subdomains are served over HTTPS.',
      });
    }
    return pass(`HSTS is enabled with max-age=${maxAge} and includeSubDomains.`, { evidence });
  },
});

export const cspPresentRule = defineRule({
  id: 'security/csp-present',
  category: 'security',
  title: 'Content-Security-Policy is enforced',
  description: 'A Content Security Policy restricts where scripts, styles and other resources can load from and is the main defence-in-depth control against cross-site scripting (XSS).',
  severity: 'medium',
  recommendation: "Start with `Content-Security-Policy-Report-Only` to collect violations, then enforce a policy such as `default-src 'self'; script-src 'self' 'nonce-…'; object-src 'none'; base-uri 'none'`.",
  references: ['https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CSP', 'https://csp.withgoogle.com/docs/strict-csp.html'],
  run(ctx) {
    const header = mainHeader(ctx, 'content-security-policy');
    const meta = ctx.page.$('meta[http-equiv="Content-Security-Policy" i]').attr('content');
    const reportOnly = mainHeader(ctx, 'content-security-policy-report-only');
    if (header) return pass('A Content-Security-Policy header is enforced.', { evidence: [ev('Header', header)] });
    if (meta) {
      return warn('CSP is only set with a <meta> tag, which cannot use frame-ancestors, report-uri or sandbox.', {
        evidence: [ev('Meta', meta)],
        severity: 'low',
        recommendation: 'Send the policy as an HTTP response header instead of (or in addition to) the meta tag.',
      });
    }
    if (reportOnly) {
      return warn('CSP is deployed in report-only mode: violations are reported but not blocked.', {
        evidence: [ev('Report-Only', reportOnly)],
        recommendation: 'Once reports look clean, switch the header to `Content-Security-Policy` to enforce it.',
      });
    }
    return fail('No Content-Security-Policy is set.');
  },
});

function enforcedCsp(ctx: Parameters<typeof cspPresentRule.run>[0]): string | null {
  return mainHeader(ctx, 'content-security-policy') ?? ctx.page.$('meta[http-equiv="Content-Security-Policy" i]').attr('content') ?? null;
}

export const cspScriptRule = defineRule({
  id: 'security/csp-script-src',
  category: 'security',
  title: 'CSP restricts script execution',
  description: "A CSP that permits 'unsafe-inline', 'unsafe-eval' or broad wildcards in script-src gives little protection against XSS.",
  severity: 'high',
  recommendation: "Remove 'unsafe-inline' and 'unsafe-eval' from script-src; use nonces or hashes (optionally with 'strict-dynamic') instead of host allow-lists.",
  references: ['https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/script-src', 'https://csp.withgoogle.com/docs/strict-csp.html'],
  run(ctx) {
    const value = enforcedCsp(ctx);
    if (!value) return skip('No enforced CSP to analyse (see security/csp-present).');
    const issues = analyzeScriptSrc(parseCsp(value));
    if (issues.length === 0) return pass('script-src does not allow unsafe-inline, unsafe-eval or wildcard sources.', { evidence: [ev('Policy', value)] });
    const severity = issues.some((i) => i.severity === 'high') ? 'high' : 'medium';
    const missingDirective = issues.some((i) => i.message.startsWith('No script-src'));
    return fail(issues.map((i) => i.message).join('. ') + '.', {
      severity,
      evidence: [ev('Policy', value)],
      ...(missingDirective
        ? { recommendation: "Add a script-src directive (or default-src) to the policy, for example `script-src 'self' 'nonce-{random}' 'strict-dynamic'; object-src 'none'; base-uri 'none'`. The current policy does not restrict scripts at all." }
        : {}),
    });
  },
});

export const cspObjectRule = defineRule({
  id: 'security/csp-object-base',
  category: 'security',
  title: 'CSP blocks plugins and <base> hijacking',
  description: "Without `object-src 'none'` plugins can execute script; without `base-uri` an injected <base> tag can redirect relative script URLs.",
  severity: 'medium',
  recommendation: "Add `object-src 'none'` and `base-uri 'none'` (or 'self') to the policy.",
  references: ['https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/base-uri'],
  run(ctx) {
    const value = enforcedCsp(ctx);
    if (!value) return skip('No enforced CSP to analyse (see security/csp-present).');
    const policy = parseCsp(value);
    const missing: string[] = [];
    const object = effectiveSources(policy, 'object-src');
    if (!object || !(object.length === 1 && object[0] === "'none'")) missing.push("object-src 'none'");
    if (!policy.has('base-uri')) missing.push('base-uri');
    if (missing.length === 0) return pass("The policy sets object-src 'none' and base-uri.");
    return fail(`The policy is missing: ${missing.join(', ')}.`, { evidence: [ev('Policy', value)] });
  },
});

export const nosniffRule = defineRule({
  id: 'security/x-content-type-options',
  category: 'security',
  title: 'X-Content-Type-Options: nosniff',
  description: 'Prevents browsers from MIME-sniffing responses into executable types, which can turn uploaded files into scripts.',
  severity: 'medium',
  recommendation: 'Send `X-Content-Type-Options: nosniff` on all responses.',
  references: [`${MDN}/X-Content-Type-Options`],
  run(ctx) {
    const value = mainHeader(ctx, 'x-content-type-options');
    if (value?.trim().toLowerCase() === 'nosniff') return pass('X-Content-Type-Options is set to nosniff.');
    return fail(value ? `X-Content-Type-Options has an invalid value "${value}".` : 'X-Content-Type-Options header is missing.');
  },
});

export const clickjackingRule = defineRule({
  id: 'security/clickjacking',
  category: 'security',
  title: 'Framing is restricted (clickjacking)',
  description: 'If other sites can embed this page in an iframe, attackers can trick users into clicking hidden buttons (clickjacking).',
  severity: 'medium',
  recommendation: "Send `Content-Security-Policy: frame-ancestors 'self'` (preferred) or `X-Frame-Options: DENY` / `SAMEORIGIN`.",
  references: [`${MDN}/X-Frame-Options`, `${MDN}/Content-Security-Policy/frame-ancestors`],
  run(ctx) {
    const csp = mainHeader(ctx, 'content-security-policy');
    const frameAncestors = csp ? parseCsp(csp).get('frame-ancestors') : undefined;
    const xfo = mainHeader(ctx, 'x-frame-options');
    if (frameAncestors) {
      if (frameAncestors.includes('*')) return fail('CSP frame-ancestors allows any origin (*).', { evidence: [ev('frame-ancestors', frameAncestors.join(' '))] });
      return pass('CSP frame-ancestors restricts framing.', { evidence: [ev('frame-ancestors', frameAncestors.join(' '))] });
    }
    if (xfo && /^(deny|sameorigin)$/i.test(xfo.trim())) return pass(`X-Frame-Options is set to ${xfo}.`);
    if (xfo) return fail(`X-Frame-Options has an unsupported value "${xfo}" (ALLOW-FROM is obsolete).`);
    return fail('Neither CSP frame-ancestors nor X-Frame-Options is set.');
  },
});

export const referrerPolicyRule = defineRule({
  id: 'security/referrer-policy',
  category: 'security',
  title: 'Referrer-Policy',
  description: 'Controls how much of the current URL is sent to other sites. Full URLs can leak tokens, search terms or private paths.',
  severity: 'low',
  recommendation: 'Send `Referrer-Policy: strict-origin-when-cross-origin` (or stricter, e.g. `no-referrer`).',
  references: [`${MDN}/Referrer-Policy`],
  run(ctx) {
    const value = mainHeader(ctx, 'referrer-policy') ?? ctx.page.$('meta[name="referrer" i]').attr('content') ?? null;
    if (!value) return warn("No Referrer-Policy is set; browsers default to 'strict-origin-when-cross-origin'.", { severity: 'low' });
    const last = value.split(',').map((v) => v.trim().toLowerCase()).filter(Boolean).pop() ?? '';
    if (last === 'unsafe-url' || last === 'no-referrer-when-downgrade') {
      return fail(`Referrer-Policy "${last}" sends full URLs to third parties.`, { evidence: [ev('Value', value)] });
    }
    return pass(`Referrer-Policy is "${last}".`, { evidence: [ev('Value', value)] });
  },
});

export const permissionsPolicyRule = defineRule({
  id: 'security/permissions-policy',
  category: 'security',
  title: 'Permissions-Policy',
  description: 'Restricts powerful browser features (camera, microphone, geolocation...) so that injected or third-party code cannot use them.',
  severity: 'low',
  recommendation: 'Send a Permissions-Policy that disables features you do not use, e.g. `Permissions-Policy: camera=(), microphone=(), geolocation=()`.',
  references: [`${MDN}/Permissions-Policy`],
  run(ctx) {
    const value = mainHeader(ctx, 'permissions-policy');
    if (value) return pass('A Permissions-Policy header is set.', { evidence: [ev('Header', value)] });
    if (mainHeader(ctx, 'feature-policy')) return warn('Only the deprecated Feature-Policy header is set.', { evidence: [ev('Header', mainHeader(ctx, 'feature-policy'))] });
    return fail('Permissions-Policy header is missing.');
  },
});

export const coopRule = defineRule({
  id: 'security/cross-origin-opener-policy',
  category: 'security',
  title: 'Cross-Origin-Opener-Policy',
  description: 'COOP isolates the page from cross-origin windows it opens or is opened by, mitigating cross-window attacks such as XS-Leaks.',
  severity: 'low',
  recommendation: 'Send `Cross-Origin-Opener-Policy: same-origin` (or `same-origin-allow-popups` if you rely on OAuth/payment pop-ups).',
  references: [`${MDN}/Cross-Origin-Opener-Policy`],
  run(ctx) {
    const value = mainHeader(ctx, 'cross-origin-opener-policy');
    if (!value) return warn('Cross-Origin-Opener-Policy header is missing.');
    if (/unsafe-none/i.test(value)) return warn('COOP is explicitly set to unsafe-none.', { evidence: [ev('Header', value)] });
    return pass(`Cross-Origin-Opener-Policy is "${value}".`);
  },
});

export const xssProtectionRule = defineRule({
  id: 'security/x-xss-protection',
  category: 'security',
  title: 'Legacy X-XSS-Protection is not enabled',
  description: 'The XSS auditor this header controls was removed from browsers; enabling it in older browsers can introduce information leaks.',
  severity: 'low',
  recommendation: 'Remove the header or set `X-XSS-Protection: 0`, and rely on a Content-Security-Policy instead.',
  references: [`${MDN}/X-XSS-Protection`],
  run(ctx) {
    const value = mainHeader(ctx, 'x-xss-protection');
    if (!value || value.trim().startsWith('0')) return pass(value ? 'X-XSS-Protection is disabled (0).' : 'X-XSS-Protection is not set.');
    return fail(`X-XSS-Protection is set to "${value}".`);
  },
});

export const disclosureRule = defineRule({
  id: 'security/server-disclosure',
  category: 'security',
  title: 'Server software versions are not disclosed',
  description: 'Version numbers in response headers help attackers find known vulnerabilities for your exact stack.',
  severity: 'low',
  recommendation: 'Remove `X-Powered-By`, `X-AspNet-Version` and similar headers, and configure the web server to omit its version (e.g. `server_tokens off` in nginx).',
  references: ['https://owasp.org/www-project-secure-headers/'],
  run(ctx) {
    const leaks: string[] = [];
    const server = mainHeader(ctx, 'server');
    if (server && /\d/.test(server)) leaks.push(`Server: ${server}`);
    for (const name of ['x-powered-by', 'x-aspnet-version', 'x-aspnetmvc-version', 'x-generator', 'x-runtime']) {
      const value = mainHeader(ctx, name);
      if (value) leaks.push(`${name}: ${value}`);
    }
    if (leaks.length === 0) return pass('No version-revealing headers found.');
    return fail(`${leaks.length} header(s) disclose server technology.`, { evidence: leaks.map((l) => ev('Header', l)) });
  },
});
