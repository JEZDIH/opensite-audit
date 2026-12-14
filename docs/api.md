# HTTP API

The server (`npm start` or `opensite-audit serve`) exposes a JSON API under `/api`. All responses are
JSON unless noted. Errors use one shape:

```json
{ "error": "invalid_request", "message": "Only http and https URLs are supported (got \"ftp:\")" }
```

| `error` | Status | Meaning |
| --- | --- | --- |
| `invalid_request` | 400 | Body or query failed validation |
| `blocked_destination` | 400 | The URL resolves to a private, loopback, link-local or otherwise restricted address, or uses a disallowed port |
| `unresolvable_host` | 400 | DNS lookup failed |
| `unauthorized` | 401 | `OSA_API_TOKEN` is set and the bearer token is missing or wrong |
| `not_found` | 404 | Unknown audit, finding or route |
| `rate_limited` | 429 | Too many requests from this client |
| `ai_disabled` | 501 | No AI key configured on the server |
| `ai_failed` | 502 | The AI provider returned an error or declined |
| `busy` | 503 | The audit queue is full |

## Authentication

When `OSA_API_TOKEN` is set, every endpoint except `GET /api/health` and `GET /api/config` requires:

```
Authorization: Bearer <OSA_API_TOKEN>
```

Tokens are compared in constant time. The dashboard asks for the token once and keeps it in
`sessionStorage` for the browser tab.

## Rate limits

- All `/api` routes: `OSA_RATE_LIMIT_PER_MINUTE` requests per client IP per minute (default 120).
- `POST /api/audits`: `OSA_AUDIT_RATE_LIMIT_PER_MINUTE` (default 6).
- `POST /api/audits/:id/explain`: 10 per minute.

Responses include `x-ratelimit-*` headers. Behind a reverse proxy, set `OSA_TRUST_PROXY=true` so the
client IP comes from `X-Forwarded-For`.

## Endpoints

### `GET /api/health`

```json
{ "status": "ok", "version": "0.1.0", "queue": { "active": 0, "queued": 0 } }
```

### `GET /api/config`

Public server capabilities, used by the dashboard.

```json
{
  "version": "0.1.0",
  "authRequired": false,
  "ai": { "enabled": false, "model": null },
  "lighthouse": false,
  "allowPrivateTargets": false,
  "categories": ["security", "performance", "seo", "accessibility"]
}
```

### `GET /api/rules`

`{ "rules": [ { "id", "category", "title", "description", "severity", "source", "wcag"?, "references" } ] }`

### `POST /api/audits`

Queues an audit. The URL is validated and its host resolved before the job is accepted.

```json
{
  "url": "https://example.com",
  "categories": ["security", "seo"],
  "options": { "maxLinks": 20, "formFactor": "desktop", "rules": { "seo/hreflang": "off" } }
}
```

`categories` and `options` are optional. Unknown fields are rejected. Response: `202 Accepted` with a
`Location` header and the job:

```json
{ "id": "6f0c…", "url": "https://example.com/", "status": "queued", "phase": null, "createdAt": "…", "finishedAt": null, "error": null }
```

### `GET /api/audits/:id`

Returns the job plus `result` (the full [audit result](#audit-result)) once it has finished.
`status` is `queued`, `running`, `completed` or `failed`. Poll every second or two while it is
`queued`/`running`.

### `GET /api/audits?limit=50&offset=0&url=example`

```json
{ "total": 12, "active": [ /* running or queued jobs, first page only */ ], "items": [ { "id", "url", "status", "startedAt", "finishedAt", "overallScore", "scores": [{ "category", "score" }], "failCount", "error" } ] }
```

### `GET /api/audits/:id/report.html`

The self-contained HTML report, served with `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; img-src data:`.
Add `?download=1` for `Content-Disposition: attachment`.

### `GET /api/audits/:id/report.json`

The raw audit result as a download.

### `DELETE /api/audits/:id`

`204 No Content`, or `404`.

### `POST /api/audits/:id/explain`

Body `{ "findingId": "security/hsts" }`. Returns `{ "findingId", "model", "explanation" }` (Markdown).
Requires an AI key on the server; see the README.

## Audit result

The JSON written by `--json` and returned by the API (`schemaVersion: 1`). Abbreviated:

```jsonc
{
  "id": "uuid",
  "schemaVersion": 1,
  "toolVersion": "0.1.0",
  "url": "https://example.com/",
  "startedAt": "ISO-8601", "finishedAt": "ISO-8601", "durationMs": 4210,
  "categories": ["security", "performance", "seo", "accessibility"],
  "page": { "requestedUrl", "finalUrl", "statusCode", "redirectChain", "contentType", "responseTimeMs", "htmlBytes", "title" },
  "scores": [{ "category": "security", "score": 76, "counts": { "pass": 12, "fail": 5, "warn": 2, "info": 1, "error": 0, "skipped": 0 }, "lighthouseScore": 100 }],
  "overallScore": 80,
  "vitals": { "source": "lighthouse-lab", "lcpMs": 1619, "cls": 0.091, "tbtMs": 0, "fcpMs": 1107, "speedIndexMs": 1500, "ttiMs": 1700 },
  "findings": [{
    "id": "security/hsts", "ruleId": "security/hsts", "category": "security",
    "title": "Strict-Transport-Security (HSTS)",
    "status": "fail",            // pass | fail | warn | info | error | skipped
    "severity": "high",          // critical | high | medium | low | info
    "message": "…", "description": "…", "recommendation": "…",
    "evidence": [{ "label": "Header", "value": "…" }],
    "references": ["https://…"],
    "source": "static",          // static | lighthouse
    "wcag": "1.1.1"              // accessibility rules only
  }],
  "notes": ["…"],
  "fatalError": null              // set when the page could not be loaded at all
}
```

`vitals` is `null` when Lighthouse did not run. A result with `fatalError` has no findings or scores.
