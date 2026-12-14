import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';

/**
 * A local website with deliberately good and bad pages, used by integration and e2e tests.
 * Every expectation in the tests is derived from what this server actually serves.
 */

const GOOD_PAGE = (origin: string) => `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Fixture Good Page — OpenSite Audit tests</title>
  <meta name="description" content="A well-formed fixture page used by the OpenSite Audit integration test suite to verify passing checks.">
  <link rel="canonical" href="${origin}/good">
  <meta property="og:title" content="Fixture good page">
  <meta property="og:type" content="website">
  <meta property="og:url" content="${origin}/good">
  <meta property="og:image" content="${origin}/img.png">
  <meta name="twitter:card" content="summary">
  <link rel="stylesheet" href="/assets/style.css">
  <script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"Fixture Org","url":"${origin}"}</script>
  <script src="/assets/app.min.js" defer></script>
</head>
<body>
  <a href="#content">Skip to main content</a>
  <header><nav aria-label="Main"><a href="/good">Home</a> <a href="/about">About us</a></nav></header>
  <main id="content">
    <h1>Fixture good page</h1>
    <h2>Section</h2>
    <img src="/img.png" alt="A small test image" width="10" height="10">
    <form action="/search" method="get">
      <label for="q">Search</label>
      <input id="q" name="q" type="search">
      <button type="submit">Search</button>
    </form>
    <button type="button" aria-label="Close dialog"><svg aria-hidden="true"></svg></button>
  </main>
</body>
</html>`;

const BAD_PAGE = `<html>
<head>
  <meta name="viewport" content="width=device-width, user-scalable=no">
  <script src="/assets/app.js"></script>
  <script src="/assets/legacy.js"></script>
  <script src="/assets/tracker.js"></script>
  <script type="application/ld+json">{ "@context": "https://schema.org", "@type": "Product", </script>
  <meta name="robots" content="noindex">
</head>
<body>
  <h1>First</h1><h1>Second</h1><h4>Skipped levels</h4>
  <img src="/img.png">
  <input type="text" name="email">
  <div role="buton">Not a role</div>
  <div onclick="go()">Click me</div>
  <span tabindex="3">Focus trap</span>
  <a href="/missing">click here</a>
  <a href="/gone"><img src="/img.png" alt=""></a>
  <p style="color:#999999;background-color:#ffffff">Low contrast text</p>
  <span aria-hiden="true">typo attribute</span>
  <div aria-labelledby="does-not-exist">x</div>
  <iframe src="/good"></iframe>
  <video src="/v.mp4" autoplay></video>
  <form action="http://insecure.example/login"><input type="password" aria-label="Password"></form>
</body>
</html>`;

const UNMINIFIED_JS = Array.from({ length: 120 }, (_, i) => `function handler${i}(event) {\n  if (event) {\n    console.log('handler ${i}', event);\n  }\n}\n`).join('\n');

export interface FixtureSite {
  origin: string;
  port: number;
  server: Server;
  close(): Promise<void>;
}

function send(res: ServerResponse, status: number, body: string | Buffer, headers: Record<string, string | string[]> = {}) {
  res.writeHead(status, { 'content-length': Buffer.byteLength(body), ...headers });
  res.end(body);
}

export async function startFixtureSite(port = 0): Promise<FixtureSite> {
  let origin = '';
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', origin);
    const gzip = /gzip/.test(String(req.headers['accept-encoding'] ?? ''));
    switch (url.pathname) {
      case '/':
      case '/good': {
        const html = Buffer.from(GOOD_PAGE(origin));
        const body = gzip ? gzipSync(html) : html;
        return send(res, 200, body, {
          'content-type': 'text/html; charset=utf-8',
          ...(gzip ? { 'content-encoding': 'gzip' } : {}),
          'content-security-policy': "default-src 'self'; script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'self'",
          'x-content-type-options': 'nosniff',
          'referrer-policy': 'strict-origin-when-cross-origin',
          'permissions-policy': 'camera=(), microphone=()',
          'cross-origin-opener-policy': 'same-origin',
          'set-cookie': '__Host-session=abc; Path=/; Secure; HttpOnly; SameSite=Lax',
        });
      }
      case '/bad': {
        const headers: Record<string, string | string[]> = {
          'content-type': 'text/html',
          server: 'Apache/2.4.1 (Unix)',
          'x-powered-by': 'PHP/5.6.40',
          'x-xss-protection': '1; mode=block',
          'referrer-policy': 'unsafe-url',
          'set-cookie': ['sessionid=abc123; Path=/', 'theme=dark; Path=/'],
        };
        if (req.headers.origin) {
          headers['access-control-allow-origin'] = String(req.headers.origin);
          headers['access-control-allow-credentials'] = 'true';
        }
        return send(res, 200, BAD_PAGE, headers);
      }
      case '/redirect':
        return send(res, 302, '', { location: '/good' });
      case '/loop':
        return send(res, 302, '', { location: '/loop' });
      case '/about':
      case '/search':
        return send(res, 200, '<!doctype html><title>ok</title>', { 'content-type': 'text/html' });
      case '/robots.txt':
        return send(res, 200, `User-agent: *\nDisallow: /private\n\nSitemap: ${origin}/sitemap.xml\n`, { 'content-type': 'text/plain' });
      case '/sitemap.xml':
        return send(res, 200, `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${origin}/good</loc></url><url><loc>${origin}/about</loc></url></urlset>`, { 'content-type': 'application/xml' });
      case '/.well-known/security.txt':
        return send(res, 200, `Contact: mailto:security@example.com\nExpires: 2099-01-01T00:00:00.000Z\n`, { 'content-type': 'text/plain' });
      case '/assets/app.min.js': {
        const js = Buffer.from('(function(){var a=1;window.fixture=a})();'.repeat(60));
        return send(res, 200, gzip ? gzipSync(js) : js, { 'content-type': 'application/javascript', 'cache-control': 'public, max-age=31536000, immutable', ...(gzip ? { 'content-encoding': 'gzip' } : {}) });
      }
      case '/assets/style.css': {
        const css = Buffer.from('body{margin:0;font-family:sans-serif}'.repeat(40));
        return send(res, 200, gzip ? gzipSync(css) : css, { 'content-type': 'text/css', 'cache-control': 'public, max-age=31536000, immutable', ...(gzip ? { 'content-encoding': 'gzip' } : {}) });
      }
      case '/assets/app.js':
      case '/assets/legacy.js':
      case '/assets/tracker.js':
        return send(res, 200, UNMINIFIED_JS, { 'content-type': 'application/javascript', 'cache-control': 'no-cache' });
      case '/img.png': {
        // 1x1 transparent PNG
        const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
        return send(res, 200, png, { 'content-type': 'image/png', 'cache-control': 'public, max-age=31536000' });
      }
      case '/huge':
        return send(res, 200, `<html><body>${'x'.repeat(2 * 1024 * 1024)}</body></html>`, { 'content-type': 'text/html' });
      case '/json':
        return send(res, 200, '{"ok":true}', { 'content-type': 'application/json' });
      default:
        return send(res, 404, '<!doctype html><title>Not found</title><h1>404</h1>', { 'content-type': 'text/html' });
    }
  });
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  const actualPort = (server.address() as AddressInfo).port;
  origin = `http://127.0.0.1:${actualPort}`;
  return {
    origin,
    port: actualPort,
    server,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
