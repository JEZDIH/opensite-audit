import { describe, expect, it } from 'vitest';
import { BlockedDestinationError, ValidationError } from '../../src/core/errors.js';
import { blockedAddressReason, LOCAL_POLICY, normalizeUrlInput, PUBLIC_POLICY, resolveHost, validateUrl } from '../../src/core/net/ssrf.js';

describe('blockedAddressReason', () => {
  it.each([
    '127.0.0.1', '127.1.2.3', '10.0.0.1', '172.16.5.4', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0',
    '255.255.255.255', '224.0.0.1', '::1', '::', 'fe80::1', 'fc00::1', 'fd12:3456::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1',
    '64:ff9b::7f00:1', '2002:7f00:1::', '198.18.0.1', '192.0.2.1',
  ])('blocks %s', (ip) => {
    expect(blockedAddressReason(ip)).not.toBeNull();
  });

  it.each(['8.8.8.8', '1.1.1.1', '93.184.215.14', '2606:4700:4700::1111', '2001:4860:4860::8888'])('allows public address %s', (ip) => {
    expect(blockedAddressReason(ip)).toBeNull();
  });
});

describe('validateUrl', () => {
  it('normalises bare hosts to https', () => {
    expect(normalizeUrlInput('example.com/path')).toBe('https://example.com/path');
    expect(normalizeUrlInput('  http://example.com ')).toBe('http://example.com');
  });

  it.each(['ftp://example.com', 'file:///etc/passwd', 'javascript:alert(1)', 'gopher://x.test', 'data:text/html,x'])('rejects scheme in %s', (url) => {
    expect(() => validateUrl(url, PUBLIC_POLICY)).toThrow(ValidationError);
  });

  it('rejects credentials, empty and overlong input', () => {
    expect(() => validateUrl('https://user:pass@example.com', PUBLIC_POLICY)).toThrow(ValidationError);
    expect(() => validateUrl('', PUBLIC_POLICY)).toThrow(ValidationError);
    expect(() => validateUrl(`https://example.com/${'a'.repeat(3000)}`, PUBLIC_POLICY)).toThrow(ValidationError);
    expect(() => validateUrl('not a url', PUBLIC_POLICY)).toThrow(ValidationError);
  });

  it.each([
    'http://localhost/', 'http://LOCALHOST./', 'http://app.localhost/', 'http://127.0.0.1/', 'http://[::1]/', 'http://169.254.169.254/latest/meta-data/',
    'http://metadata.google.internal/', 'http://printer.local/', 'http://intranet/', 'http://2130706433/', 'http://0x7f000001/', 'http://017700000001/',
    'http://[::ffff:7f00:1]/', 'http://10.1.1.1:8080/', 'http://router.home.arpa/',
  ])('blocks private destination %s under the public policy', (url) => {
    expect(() => validateUrl(url, PUBLIC_POLICY)).toThrow(BlockedDestinationError);
  });

  it('enforces the port allow-list', () => {
    expect(() => validateUrl('https://example.com:22/', PUBLIC_POLICY)).toThrow(BlockedDestinationError);
    expect(validateUrl('https://example.com:8443/', PUBLIC_POLICY).port).toBe('8443');
  });

  it('allows public hosts and, with the local policy, private ones', () => {
    expect(validateUrl('https://example.com/a?b=1', PUBLIC_POLICY).href).toBe('https://example.com/a?b=1');
    expect(validateUrl('http://127.0.0.1:3000/', LOCAL_POLICY).hostname).toBe('127.0.0.1');
  });
});

describe('resolveHost', () => {
  it('rejects names that resolve to loopback under the public policy', async () => {
    await expect(resolveHost('localhost', PUBLIC_POLICY)).rejects.toBeInstanceOf(BlockedDestinationError);
    await expect(resolveHost('127.0.0.1', PUBLIC_POLICY)).rejects.toBeInstanceOf(BlockedDestinationError);
  });

  it('allows loopback with the local policy', async () => {
    const addresses = await resolveHost('127.0.0.1', LOCAL_POLICY);
    expect(addresses[0]?.address).toBe('127.0.0.1');
  });
});
