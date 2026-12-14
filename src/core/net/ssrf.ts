import { lookup as dnsLookup } from 'node:dns/promises';
import type { LookupAddress } from 'node:dns';
import { isIP } from 'node:net';
import ipaddr from 'ipaddr.js';
import { BlockedDestinationError, ValidationError } from '../errors.js';

/**
 * Network policy applied to every outbound connection made during an audit.
 *
 * The public API server always uses `allowPrivate: false`, so a caller cannot make
 * the server reach loopback, RFC 1918, link-local (cloud metadata), CGNAT or other
 * non-global addresses — neither directly, through DNS, nor through redirects.
 */
export interface NetworkPolicy {
  allowPrivate: boolean;
  /** When set, only these ports may be contacted. `null` allows any port. */
  allowedPorts: number[] | null;
}

export const PUBLIC_POLICY: NetworkPolicy = { allowPrivate: false, allowedPorts: [80, 443, 8080, 8443] };
export const LOCAL_POLICY: NetworkPolicy = { allowPrivate: true, allowedPorts: null };

const MAX_URL_LENGTH = 2048;

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'metadata',
  'metadata.google.internal',
  'metadata.goog',
  'instance-data',
  'instance-data.ec2.internal',
]);

const BLOCKED_SUFFIXES = ['.localhost', '.local', '.internal', '.home.arpa', '.lan', '.intranet', '.corp'];

/** Returns a reason string when the IP must not be contacted under a public policy. */
export function blockedAddressReason(ip: string): string | null {
  if (!ipaddr.isValid(ip)) return 'not a valid IP address';
  let addr = ipaddr.parse(ip);
  if (addr.kind() === 'ipv6') {
    const v6 = addr as ipaddr.IPv6;
    if (v6.isIPv4MappedAddress()) addr = v6.toIPv4Address();
  }
  const range = addr.range();
  // ipaddr.js labels globally routable addresses as "unicast"; everything else is special-purpose.
  if (range !== 'unicast') return `address ${ip} is in the "${range}" range`;
  return null;
}

/** Normalises user input into a URL: adds https:// when no scheme is given. */
export function normalizeUrlInput(input: string): string {
  const trimmed = input.trim();
  if (!/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return `https://${trimmed}`;
  return trimmed;
}

function hostnameReason(hostname: string): string | null {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  if (BLOCKED_HOSTNAMES.has(host)) return `host "${host}" is a reserved local name`;
  if (BLOCKED_SUFFIXES.some((suffix) => host.endsWith(suffix))) return `host "${host}" uses a private-network suffix`;
  if (!host.includes('.') && isIP(host) === 0) return `host "${host}" is not a fully qualified domain name`;
  return null;
}

function bareHost(hostname: string): string {
  return hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;
}

/**
 * Validates a URL against the policy without touching the network.
 * Throws `ValidationError` for malformed input and `BlockedDestinationError` for disallowed targets.
 */
export function validateUrl(input: string, policy: NetworkPolicy): URL {
  if (typeof input !== 'string' || input.length === 0) throw new ValidationError('URL is required');
  if (input.length > MAX_URL_LENGTH) throw new ValidationError(`URL is longer than ${MAX_URL_LENGTH} characters`);
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new ValidationError('URL is not valid');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new ValidationError(`Only http and https URLs are supported (got "${url.protocol}")`);
  }
  if (url.username || url.password) throw new ValidationError('URLs with embedded credentials are not allowed');
  if (!url.hostname) throw new ValidationError('URL has no host');

  const port = url.port ? Number(url.port) : url.protocol === 'https:' ? 443 : 80;
  if (policy.allowedPorts && !policy.allowedPorts.includes(port)) {
    throw new BlockedDestinationError(`Port ${port} is not allowed (allowed: ${policy.allowedPorts.join(', ')})`);
  }

  if (!policy.allowPrivate) {
    const host = bareHost(url.hostname);
    if (isIP(host)) {
      const reason = blockedAddressReason(host);
      if (reason) throw new BlockedDestinationError(`Destination blocked: ${reason}`);
    } else {
      const reason = hostnameReason(host);
      if (reason) throw new BlockedDestinationError(`Destination blocked: ${reason}`);
    }
  }
  return url;
}

type LookupCallback = (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;

/**
 * A `dns.lookup`-compatible function that rejects non-public addresses at connection time.
 * Because the check runs on the exact addresses used for the socket, DNS rebinding between
 * validation and connection cannot bypass it.
 */
export function createGuardedLookup(policy: NetworkPolicy) {
  return function guardedLookup(
    hostname: string,
    options: { all?: boolean; family?: number | string } | number | LookupCallback,
    maybeCallback?: LookupCallback,
  ): void {
    const callback = (typeof options === 'function' ? options : maybeCallback) as LookupCallback;
    const opts = typeof options === 'object' && options !== null ? options : {};
    resolveHost(hostname, policy)
      .then((addresses) => {
        if (opts.all) {
          callback(null, addresses);
        } else {
          const first = addresses[0]!;
          callback(null, first.address, first.family);
        }
      })
      .catch((error: NodeJS.ErrnoException) => callback(error, ''));
  };
}

/** Resolves a hostname and enforces the policy on every returned address. */
export async function resolveHost(hostname: string, policy: NetworkPolicy): Promise<LookupAddress[]> {
  const host = bareHost(hostname);
  let addresses: LookupAddress[];
  if (isIP(host)) {
    addresses = [{ address: host, family: isIP(host) }];
  } else {
    addresses = await dnsLookup(host, { all: true, verbatim: true });
  }
  if (addresses.length === 0) throw new Error(`No addresses found for ${host}`);
  if (!policy.allowPrivate) {
    const nameReason = isIP(host) ? null : hostnameReason(host);
    if (nameReason) throw new BlockedDestinationError(`Destination blocked: ${nameReason}`);
    for (const { address } of addresses) {
      const reason = blockedAddressReason(address);
      if (reason) throw new BlockedDestinationError(`Destination blocked: ${host} resolves to a non-public address (${reason})`);
    }
  }
  return addresses;
}
