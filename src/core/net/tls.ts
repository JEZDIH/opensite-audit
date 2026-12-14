import { connect } from 'node:tls';
import type { DetailedPeerCertificate } from 'node:tls';
import { resolveHost } from './ssrf.js';
import type { NetworkPolicy } from './ssrf.js';

export interface TlsInfo {
  authorized: boolean;
  authorizationError: string | null;
  protocol: string | null;
  alpnProtocol: string | null;
  subject: string | null;
  issuer: string | null;
  subjectAltNames: string[];
  validFrom: string | null;
  validTo: string | null;
  daysRemaining: number | null;
  selfSigned: boolean;
}

/** Opens a TLS connection (to a policy-validated address) and reports certificate details. */
export async function inspectTls(hostname: string, port: number, policy: NetworkPolicy, timeoutMs: number): Promise<TlsInfo> {
  const [address] = await resolveHost(hostname, policy);
  return new Promise<TlsInfo>((resolve, reject) => {
    const socket = connect({
      host: address!.address,
      port,
      servername: /^[\d.]+$|:/.test(hostname) ? undefined : hostname,
      ALPNProtocols: ['h2', 'http/1.1'],
      rejectUnauthorized: false,
      timeout: timeoutMs,
    });
    const fail = (error: Error) => {
      socket.destroy();
      reject(error);
    };
    socket.once('timeout', () => fail(new Error(`TLS handshake timed out after ${timeoutMs} ms`)));
    socket.once('error', fail);
    socket.once('secureConnect', () => {
      const cert = socket.getPeerCertificate(true) as DetailedPeerCertificate | Record<string, never>;
      const hasCert = cert && Object.keys(cert).length > 0;
      const validTo = hasCert ? (cert as DetailedPeerCertificate).valid_to : null;
      const expires = validTo ? new Date(validTo) : null;
      const daysRemaining = expires ? Math.floor((expires.getTime() - Date.now()) / 86_400_000) : null;
      const c = cert as DetailedPeerCertificate;
      const info: TlsInfo = {
        authorized: socket.authorized,
        authorizationError: socket.authorizationError ? String(socket.authorizationError) : null,
        protocol: socket.getProtocol(),
        alpnProtocol: socket.alpnProtocol || null,
        subject: hasCert ? first(c.subject?.CN) : null,
        issuer: hasCert ? first(c.issuer?.O ?? c.issuer?.CN) : null,
        subjectAltNames: hasCert && c.subjectaltname ? c.subjectaltname.split(', ').map((s) => s.replace(/^DNS:/, '')) : [],
        validFrom: hasCert ? c.valid_from : null,
        validTo,
        daysRemaining,
        selfSigned: hasCert ? c.issuerCertificate === c || c.fingerprint256 === c.issuerCertificate?.fingerprint256 : false,
      };
      socket.end();
      resolve(info);
    });
  });
}

function first(value: string | string[] | undefined): string | null {
  if (value === undefined) return null;
  return Array.isArray(value) ? (value[0] ?? null) : value;
}
