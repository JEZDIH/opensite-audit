# Deployment

OpenSite Audit's server is a single Node.js process with no database: history is stored as JSON
files in `OSA_DATA_DIR`. This guide covers running it for yourself or a team.

## 1. Build

```bash
git clone https://github.com/JEZDIH/opensite-audit.git
cd opensite-audit
npm ci                 # add --omit=optional to skip Lighthouse
npm run build
```

## 2. Configure

```bash
cp .env.example .env
```

Edit `.env`. For anything reachable by other people:

- Set `OSA_API_TOKEN` to a long random value (the file shows a command to generate one).
- Keep `OSA_ALLOW_PRIVATE_TARGETS=false`. With `true`, anyone who can use the server can make it
  send requests into your private network.
- Keep `HOST=127.0.0.1` and put a reverse proxy with TLS in front, or bind to a private interface
  protected by a firewall.

The server validates every variable at startup and refuses to start if one is invalid.

## 3. Run

```bash
node --env-file=.env dist/server/index.js
```

### systemd

```ini
# /etc/systemd/system/opensite-audit.service
[Unit]
Description=OpenSite Audit
After=network-online.target

[Service]
User=opensite
WorkingDirectory=/opt/opensite-audit
ExecStart=/usr/bin/node --env-file=/opt/opensite-audit/.env dist/server/index.js
Restart=on-failure
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/var/lib/opensite-audit
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

With `ProtectSystem=strict`, set `OSA_DATA_DIR=/var/lib/opensite-audit` and create that directory
owned by the service user.

### Reverse proxy (Caddy example)

```
audit.example.com {
    reverse_proxy 127.0.0.1:8787
}
```

Set `OSA_TRUST_PROXY=true` when a proxy you control is in front, so rate limits apply per client.

## Lighthouse on a server

Set `OSA_ENABLE_LIGHTHOUSE=true` and install Chrome or Chromium (`CHROME_PATH` if it is not found
automatically). Each Lighthouse run starts a headless browser and needs roughly a CPU core and several
hundred MB of memory, so keep `OSA_MAX_CONCURRENT_AUDITS` low. Under the default network policy,
Chrome is started with a proxy that blocks private destinations, so pages cannot use the browser to
reach internal services. OpenSite Audit never passes `--no-sandbox`; where Chrome's sandbox cannot start
(some containers), Lighthouse-based checks are reported as *Not performed* with Chrome's error as the reason.

## Health checks and logs

`GET /api/health` returns `{"status":"ok"}` and queue counts, without authentication. Logs are JSON
lines (pino) on stdout; the `Authorization` and `Cookie` headers are redacted.

## Upgrading

Pull, `npm ci`, `npm run build`, restart. Stored results carry a `schemaVersion`; version 0.1.0 writes
schema version 1.
