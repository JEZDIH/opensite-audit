import { defineRule, ev, fail, info, pass, warn } from '../../rule.js';
import { headerList } from '../../net/http.js';
import { isHttps } from '../shared.js';

export interface ParsedCookie {
  name: string;
  secure: boolean;
  httpOnly: boolean;
  sameSite: string | null;
  domain: string | null;
  path: string | null;
}

export function parseSetCookie(value: string): ParsedCookie {
  const [pair = '', ...attrs] = value.split(';');
  const name = pair.split('=')[0]!.trim();
  const cookie: ParsedCookie = { name, secure: false, httpOnly: false, sameSite: null, domain: null, path: null };
  for (const attr of attrs) {
    const [rawKey = '', ...rest] = attr.split('=');
    const key = rawKey.trim().toLowerCase();
    const val = rest.join('=').trim();
    if (key === 'secure') cookie.secure = true;
    else if (key === 'httponly') cookie.httpOnly = true;
    else if (key === 'samesite') cookie.sameSite = val.toLowerCase();
    else if (key === 'domain') cookie.domain = val;
    else if (key === 'path') cookie.path = val;
  }
  return cookie;
}

const SESSION_LIKE = /sess|sid|auth|token|login|jwt|remember|csrf|xsrf/i;

export function cookieIssues(cookie: ParsedCookie, https: boolean): string[] {
  const issues: string[] = [];
  if (https && !cookie.secure) issues.push('missing Secure');
  if (!cookie.httpOnly && SESSION_LIKE.test(cookie.name)) issues.push('missing HttpOnly (looks like a session/auth cookie)');
  if (!cookie.sameSite) issues.push('no SameSite attribute (browser default applies)');
  if (cookie.sameSite === 'none' && !cookie.secure) issues.push('SameSite=None requires Secure');
  if (cookie.name.startsWith('__Host-') && (!cookie.secure || cookie.domain || cookie.path !== '/')) issues.push('__Host- prefix requires Secure, Path=/ and no Domain');
  if (cookie.name.startsWith('__Secure-') && !cookie.secure) issues.push('__Secure- prefix requires Secure');
  return issues;
}

export const cookieRule = defineRule({
  id: 'security/cookies',
  category: 'security',
  title: 'Cookies use secure attributes',
  description: 'Cookies without Secure can leak over HTTP; without HttpOnly they are readable by injected scripts; without SameSite they are sent on cross-site requests (CSRF).',
  severity: 'medium',
  recommendation: 'Set cookies with `Secure; HttpOnly; SameSite=Lax` (or Strict). Use the `__Host-` prefix for session cookies.',
  references: ['https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Cookies#security', 'https://owasp.org/www-community/controls/SecureCookieAttribute'],
  run(ctx) {
    const values = headerList(ctx.page.response, 'set-cookie');
    if (values.length === 0) return info('The page response sets no cookies (cookies set by JavaScript or other requests are not analysed).');
    const https = isHttps(ctx);
    const problems: string[] = [];
    let highRisk = false;
    for (const value of values) {
      const cookie = parseSetCookie(value);
      const issues = cookieIssues(cookie, https);
      if (issues.length) {
        problems.push(`${cookie.name}: ${issues.join('; ')}`);
        if (issues.some((i) => i.startsWith('missing Secure') || i.startsWith('missing HttpOnly'))) highRisk = true;
      }
    }
    if (problems.length === 0) return pass(`${values.length} cookie(s) set with appropriate attributes.`);
    const evidence = problems.map((p) => ev('Cookie', p));
    return highRisk
      ? fail(`${problems.length} of ${values.length} cookie(s) lack security attributes.`, { evidence })
      : warn(`${problems.length} of ${values.length} cookie(s) could use stricter attributes.`, { evidence, severity: 'low' });
  },
});
