import { defineRule, ev, fail, pass, skip, warn } from '../../rule.js';
import { getTls, isHttps } from '../shared.js';

export const certificateRule = defineRule({
  id: 'security/tls-certificate',
  category: 'security',
  title: 'TLS certificate is valid',
  description: 'Browsers show a full-page warning for expired, self-signed or mismatched certificates, and users who click through are exposed to interception.',
  severity: 'critical',
  recommendation: 'Install a certificate issued by a publicly trusted CA that covers this hostname, include the full intermediate chain, and automate renewal (e.g. ACME / Let\'s Encrypt).',
  references: ['https://developer.mozilla.org/en-US/docs/Web/Security/Transport_Layer_Security'],
  source: 'tls',
  async run(ctx) {
    if (!isHttps(ctx)) return skip('Not applicable: the site is not served over HTTPS.');
    const tls = await getTls(ctx);
    const evidence = [
      ev('Subject', tls.subject),
      ev('Issuer', tls.issuer),
      ev('Valid until', tls.validTo),
      ev('Days remaining', tls.daysRemaining),
      ev('Names', tls.subjectAltNames.slice(0, 10).join(', ') || null),
    ];
    if (!tls.authorized) {
      const reason = tls.authorizationError ?? 'unknown error';
      return fail(`The certificate is not trusted: ${reason}.`, { evidence });
    }
    if (tls.daysRemaining !== null && tls.daysRemaining < 0) return fail('The certificate has expired.', { evidence });
    if (tls.daysRemaining !== null && tls.daysRemaining < 7) {
      return fail(`The certificate expires in ${tls.daysRemaining} day(s).`, { severity: 'high', evidence, recommendation: 'Renew the certificate now and verify automatic renewal works.' });
    }
    if (tls.daysRemaining !== null && tls.daysRemaining < 21) {
      return warn(`The certificate expires in ${tls.daysRemaining} days.`, { severity: 'medium', evidence, recommendation: 'Check that automatic renewal is configured; renew before expiry.' });
    }
    return pass(`Trusted certificate, valid for ${tls.daysRemaining} more days.`, { evidence });
  },
});

export const tlsProtocolRule = defineRule({
  id: 'security/tls-protocol',
  category: 'security',
  title: 'Modern TLS protocol version',
  description: 'TLS 1.0 and 1.1 are deprecated (RFC 8996) and have known weaknesses. Servers should negotiate TLS 1.2 or 1.3.',
  severity: 'high',
  recommendation: 'Disable TLS 1.0/1.1 and enable TLS 1.3 alongside TLS 1.2 in your server or CDN configuration.',
  references: ['https://www.rfc-editor.org/rfc/rfc8996', 'https://ssl-config.mozilla.org/'],
  source: 'tls',
  async run(ctx) {
    if (!isHttps(ctx)) return skip('Not applicable: the site is not served over HTTPS.');
    const tls = await getTls(ctx);
    const evidence = [ev('Negotiated protocol', tls.protocol)];
    if (tls.protocol === 'TLSv1.3') return pass('The server negotiates TLS 1.3.', { evidence });
    if (tls.protocol === 'TLSv1.2') return warn('The server negotiates TLS 1.2 but not TLS 1.3.', { severity: 'low', evidence, recommendation: 'Enable TLS 1.3 for faster, more secure handshakes.' });
    return fail(`The best protocol the server offers is ${tls.protocol ?? 'unknown'}.`, { evidence });
  },
});
