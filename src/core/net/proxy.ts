import { createServer, request as httpRequest } from 'node:http';
import type { IncomingMessage, Server } from 'node:http';
import { connect as netConnect } from 'node:net';
import type { Socket } from 'node:net';
import { resolveHost } from './ssrf.js';
import type { NetworkPolicy } from './ssrf.js';

/**
 * A minimal forward proxy (HTTP + CONNECT) bound to 127.0.0.1 that applies the network
 * policy to every connection a headless browser makes. Browser-based checks route all
 * traffic through it so a scanned page cannot make the browser reach private addresses
 * (e.g. `<img src="http://169.254.169.254/">`).
 */
export interface GuardedProxy {
  url: string;
  blocked: string[];
  close(): Promise<void>;
}

function portAllowed(policy: NetworkPolicy, port: number): boolean {
  return !policy.allowedPorts || policy.allowedPorts.includes(port);
}

export async function startGuardedProxy(policy: NetworkPolicy): Promise<GuardedProxy> {
  const blocked: string[] = [];
  const sockets = new Set<Socket>();

  const server: Server = createServer((req, res) => {
    void (async () => {
      let target: URL;
      try {
        target = new URL(req.url ?? '');
        if (target.protocol !== 'http:') throw new Error('unsupported protocol');
      } catch {
        res.writeHead(400).end();
        return;
      }
      const port = Number(target.port || 80);
      try {
        if (!portAllowed(policy, port)) throw new Error(`port ${port} not allowed`);
        const [address] = await resolveHost(target.hostname, policy);
        const upstream = httpRequest(
          {
            host: address!.address,
            port,
            method: req.method,
            path: `${target.pathname}${target.search}`,
            headers: { ...stripHopHeaders(req), host: target.host },
            timeout: 30_000,
          },
          (up) => {
            res.writeHead(up.statusCode ?? 502, up.headers);
            up.pipe(res);
          },
        );
        upstream.on('error', () => res.writeHead(502).end());
        upstream.on('timeout', () => upstream.destroy());
        req.pipe(upstream);
      } catch (error) {
        blocked.push(`${target.host}: ${(error as Error).message}`);
        res.writeHead(403, { 'content-type': 'text/plain' }).end('Blocked by OpenSite Audit network policy');
      }
    })();
  });

  server.on('connect', (req: IncomingMessage, clientSocket: Socket, head: Buffer) => {
    void (async () => {
      const [host, portText] = splitHostPort(req.url ?? '');
      const port = Number(portText || 443);
      try {
        if (!host || !Number.isInteger(port)) throw new Error('invalid CONNECT target');
        if (!portAllowed(policy, port)) throw new Error(`port ${port} not allowed`);
        const [address] = await resolveHost(host, policy);
        const upstream = netConnect({ host: address!.address, port, timeout: 30_000 }, () => {
          clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
          if (head.length) upstream.write(head);
          upstream.pipe(clientSocket);
          clientSocket.pipe(upstream);
        });
        sockets.add(upstream);
        upstream.on('close', () => sockets.delete(upstream));
        upstream.on('error', () => clientSocket.destroy());
        upstream.on('timeout', () => upstream.destroy());
        clientSocket.on('error', () => upstream.destroy());
      } catch (error) {
        blocked.push(`${req.url}: ${(error as Error).message}`);
        clientSocket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
      }
    })();
  });
  server.on('connection', (socket: Socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return {
    url: `http://127.0.0.1:${port}`,
    blocked,
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  };
}

function splitHostPort(value: string): [string, string] {
  if (value.startsWith('[')) {
    const end = value.indexOf(']');
    return [value.slice(1, end), value.slice(end + 2)];
  }
  const idx = value.lastIndexOf(':');
  return idx === -1 ? [value, ''] : [value.slice(0, idx), value.slice(idx + 1)];
}

const HOP_HEADERS = new Set(['proxy-connection', 'proxy-authorization', 'connection', 'keep-alive', 'te', 'trailer', 'upgrade']);

function stripHopHeaders(req: IncomingMessage): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const [key, value] of Object.entries(req.headers)) {
    if (value !== undefined && !HOP_HEADERS.has(key)) out[key] = value;
  }
  return out;
}
