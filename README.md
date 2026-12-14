# OpenSite Audit

**An open-source website auditor for security, performance, SEO and accessibility.**
Run it from the command line, in CI, or as a self-hosted dashboard. Every result comes from a
real check against the page you point it at, and the report tells you how to fix each issue.

[![CI](https://github.com/JEZDIH/opensite-audit/actions/workflows/ci.yml/badge.svg)](https://github.com/JEZDIH/opensite-audit/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

![Audit overview of https://www.w3.org/ in the OpenSite Audit dashboard](docs/screenshots/audit-overview.png)

<sub>Screenshots are of real audits run with `scripts/capture-screenshots.mjs` on 15 December 2026. Results for a live site change over time.</sub>

## Contents

- [Features](#features)
- [Quick start](#quick-start)
- [Installation](#installation)
- [CLI usage](#cli-usage)
- [Dashboard and API](#dashboard-and-api)
- [Configuration](#configuration)
- [CI/CD and GitHub Actions](#cicd-and-github-actions)
- [AI explanations (optional)](#ai-explanations-optional)
- [How results are produced](#how-results-are-produced)
- [Architecture](#architecture)
- [Security model and limitations](#security-model-and-limitations)
- [Development](#development)
- [Contributing](#contributing)
- [Roadmap](#roadmap)
- [License](#license)

## Features

71 built-in rules across four categories. Run `opensite-audit rules` for the full list, or see [docs/rules.md](docs/rules.md).

**Security (21 rules)**: HTTPS and HTTP→HTTPS redirects; TLS certificate validity, expiry and protocol version;
HSTS; Content-Security-Policy presence and analysis (`script-src`, `unsafe-inline`/`unsafe-eval`, wildcards,
`object-src`, `base-uri`); `X-Content-Type-Options`; clickjacking protection; `Referrer-Policy`;
`Permissions-Policy`; COOP; the legacy `X-XSS-Protection` header; server/framework version disclosure;
cookie flags (`Secure`, `HttpOnly`, `SameSite`, prefixes); mixed content; insecure form targets;
Subresource Integrity on third-party scripts and styles; CORS (whether arbitrary origins are reflected,
with or without credentials); `security.txt`. For local projects, `opensite-audit deps` checks
locked dependencies against [OSV.dev](https://osv.dev) (npm, PyPI, crates.io, Go).

**Performance (16 rules)**: Core Web Vitals from a Lighthouse lab run (LCP, CLS, TBT), plus the remaining
Lighthouse performance audits. Static checks: server response time; redirect chains; document and
asset compression; cache lifetimes and validators; minification; render-blocking scripts and styles;
DOM size; image dimensions, lazy loading, weight and modern formats; HTTP/2 (via ALPN); inline script and style weight.

**SEO (15 rules)**: HTTP status; title and meta description; viewport; charset; a single `<h1>`;
`robots` meta and `X-Robots-Tag` indexability; canonical URL; Open Graph and Twitter cards; hreflang;
descriptive link text; `robots.txt`; XML sitemap; broken links (sampled, HEAD-first); JSON-LD
structured data with required properties for common types.

**Accessibility (19 rules)**: image text alternatives; `lang` attribute; document title; form labels;
button and link names; heading order; duplicate IDs; valid ARIA roles and attributes; `aria-hidden`
on focusable content; positive `tabindex`; keyboard access for click handlers; skip links / landmarks;
zoom not disabled; frame titles; autoplaying media; colour contrast (rendered, via Lighthouse/axe,
when available). Other Lighthouse accessibility audits are reported alongside when Lighthouse runs.

**Developer tooling**

- CLI with text, JSON and Markdown output, and JSON/HTML/Markdown report files.
- Self-contained HTML reports that work offline and run no scripts.
- Local audit history (`history`, `report` commands; History page in the dashboard).
- Configurable rules: turn any rule off or change its severity in a JSON config file.
- Thresholds for CI: `--fail-on <severity>` and `--min-score <n>`, with distinct exit codes.
- A composite GitHub Action (`action.yml`).
- REST API with optional bearer-token auth, rate limits and a bounded job queue.
- Optional AI explanations of individual findings using your own Anthropic API key.

**Dashboard**: responsive, light and dark themes, score rings, severity badges, expandable findings
with evidence and fixes, search and filters, history, and a rule catalogue. Its own pages are checked
with axe in both themes as part of the end-to-end tests.

<table>
<tr>
<td width="62%"><img src="docs/screenshots/finding-detail-dark.png" alt="Expanded finding in the dark theme showing why it matters, how to fix it and evidence"></td>
<td width="38%"><img src="docs/screenshots/mobile.png" alt="Audit scores on a phone-sized screen"></td>
</tr>
</table>

## Quick start

Requirements: **Node.js 22.19 or newer**. Google Chrome or Chromium is optional; it is needed only for
Lighthouse (Core Web Vitals and rendered colour contrast).

The package is not published to npm yet, so install it from source:

```bash
git clone https://github.com/JEZDIH/opensite-audit.git
cd opensite-audit
npm ci
npm run build

# Audit a page from the command line
node dist/cli/index.js audit https://example.com

# Or start the dashboard at http://127.0.0.1:8787
npm start
```

To use the `opensite-audit` command anywhere, run `npm link` inside the clone.

## Installation

| Goal | Command |
| --- | --- |
| Install dependencies (includes Lighthouse as an optional dependency) | `npm ci` |
| Skip the optional Lighthouse dependency | `npm ci --omit=optional` |
| Build CLI, server and dashboard | `npm run build` |
| Put `opensite-audit` on your `PATH` | `npm link` |

Lighthouse finds Chrome automatically. Set `CHROME_PATH` if Chrome is installed somewhere unusual.
Without Chrome, audits still run all static checks; Lighthouse-based checks are reported as
**Not performed**, with the reason.

See [docs/deployment.md](docs/deployment.md) to run the dashboard on a server.

## CLI usage

```bash
opensite-audit audit <url> [options]     # audit a page
opensite-audit history                   # list saved audits
opensite-audit report <id> -f markdown   # re-render a saved audit
opensite-audit deps [path]               # check locked dependencies via OSV.dev
opensite-audit rules                     # list rule ids
opensite-audit init                      # write opensite-audit.config.json
opensite-audit explain <id> <findingId>  # AI explanation (needs an API key)
opensite-audit serve                     # start the dashboard and API
```

Common examples:

```bash
# Security and SEO only, write reports, fail the build on high-severity failures
opensite-audit audit https://example.com -c security,seo \
  --json report.json --html report.html --fail-on high

# Desktop Lighthouse run, require an overall score of at least 80
opensite-audit audit https://example.com --lighthouse on --form-factor desktop --min-score 80

# Machine-readable output
opensite-audit audit https://example.com -f json --lighthouse off > result.json
```

| Exit code | Meaning |
| --- | --- |
| `0` | Audit completed and thresholds (if any) passed |
| `1` | A `--fail-on` or `--min-score` threshold failed |
| `2` | Invalid usage: bad arguments, invalid config, blocked or invalid URL |
| `3` | The audit could not run (e.g. target unreachable) |

Full reference: [docs/cli.md](docs/cli.md).

## Dashboard and API

`npm start` (or `opensite-audit serve`) starts a Fastify server that serves the dashboard and a JSON
API on `127.0.0.1:8787`. The server is configured with environment variables; copy
[`.env.example`](.env.example) and adjust it. The most important ones:

| Variable | Default | Purpose |
| --- | --- | --- |
| `HOST` / `PORT` | `127.0.0.1` / `8787` | Listen address |
| `OSA_API_TOKEN` | unset | Require `Authorization: Bearer <token>` for the API (16+ chars). **Set this before exposing the server.** |
| `OSA_ALLOW_PRIVATE_TARGETS` | `false` | Allow audits of private/loopback addresses. Keep `false` on any shared server. |
| `OSA_ENABLE_LIGHTHOUSE` | `false` | Run Lighthouse for API audits (needs Chrome; heavier) |
| `OSA_MAX_CONCURRENT_AUDITS` / `OSA_MAX_QUEUE` | `2` / `20` | Queue limits |
| `OSA_RATE_LIMIT_PER_MINUTE` / `OSA_AUDIT_RATE_LIMIT_PER_MINUTE` | `120` / `6` | Per-IP rate limits |

Endpoints include `POST /api/audits`, `GET /api/audits/:id`, `GET /api/audits/:id/report.html`
and `DELETE /api/audits/:id`. See [docs/api.md](docs/api.md).

![History page listing previous audits](docs/screenshots/history.png)

## Configuration

Create a config file with `opensite-audit init`, or copy
[`opensite-audit.config.example.json`](opensite-audit.config.example.json). The CLI loads
`opensite-audit.config.json` from the working directory automatically, or the file passed with `--config`.

```json
{
  "categories": ["security", "performance", "seo", "accessibility"],
  "lighthouse": "auto",
  "formFactor": "mobile",
  "maxLinks": 50,
  "rules": {
    "security/coop": "off",
    "seo/hreflang": "off",
    "security/hsts": "critical"
  },
  "thresholds": { "failOn": "high", "minScore": 70 }
}
```

Command-line flags override the file. All options are described in [docs/configuration.md](docs/configuration.md).

## CI/CD and GitHub Actions

Use the bundled composite action to audit a deployed URL on every push:

```yaml
- uses: JEZDIH/opensite-audit@v0.1.0
  with:
    url: https://staging.example.com
    categories: security,seo,accessibility
    fail-on: high
```

The action builds OpenSite Audit, runs the audit, writes `report.json`, `report.html` and
`report.md` to `opensite-audit-report/`, adds the Markdown summary to the job summary, and uploads the
reports as an artifact. See [docs/github-action.md](docs/github-action.md) for all inputs and a
plain-CLI example for other CI systems.

## AI explanations (optional)

Every check, score and fix in OpenSite Audit works without any AI service. If you want a longer,
plain-language explanation of a specific finding, you can enable it with **your own** Anthropic API key:

```bash
export OSA_AI_API_KEY=...     # or ANTHROPIC_API_KEY
opensite-audit explain <auditId> security/csp-script-src
```

In the dashboard, an **Explain with AI** button appears on findings when the server has a key. Only
that one finding (its rule, title, message, description, fix and up to 10 evidence items) and the
audited URL are sent to the API. The default model
is `claude-opus-5-5` (override with `OSA_AI_MODEL`). Requests opt in to the API's server-side
fallback (`fallbacks: "default"`), so if the model declines a request the API may retry it on
a fallback model; explanations that are still declined are reported as unavailable. Set
`OSA_AI_ENABLED=false` to disable the feature even when a key is present.

## How results are produced

- **No simulated data.** Each finding is the result of a check that actually ran. Lighthouse
  metrics are lab measurements from one headless Chrome run and are labelled as such, not as
  real-user field data.
- **Statuses are explicit.** `Passed`, `Failed`, `Warning` and `Info` are verdicts. `Not completed`
  means a check started but errored (for example, a timeout). `Not performed` means it did not run
  (disabled in config, or Lighthouse unavailable), and the reason is shown.
- **Scores.** Each category score is the weighted share of passed checks: severity weights are
  critical 25, high 15, medium 8, low 3; a warning counts half; a critical failure caps the category
  at 49. Checks without a verdict are excluded, and a category with no verdicts has no score. The
  overall score is the mean of the category scores. Lighthouse's own scores are shown next to ours
  and are never blended in.

## Architecture

```
src/
  core/          audit engine (no HTTP server or CLI code)
    net/         SSRF-guarded HTTP client, TLS inspection, guarded proxy for Chrome
    checks/      rules, grouped by category
    deps/        OSV.dev dependency scanner
    ai/          optional AI explanations
  report/        HTML, Markdown and terminal renderers (all output escaped)
  history/       file-based audit history
  cli/           commander-based CLI
  server/        Fastify API, job queue, env validation
web/             React + Vite dashboard
test/            unit and integration tests (Vitest) and a local fixture site
e2e/             Playwright end-to-end, accessibility and responsive tests
```

A rule is a small object with an id, category, severity and a `run(ctx)` function that returns one or
more outcomes. See [ARCHITECTURE.md](ARCHITECTURE.md) for the data flow, the network-security design
and how to add a rule.

## Security model and limitations

OpenSite Audit performs **passive, non-destructive checks only**: ordinary `GET`/`HEAD` requests
(one of them carries a test `Origin` header for the CORS check), the same kind of traffic a browser or search crawler would send. It
does not fuzz, brute-force, inject payloads, or attempt exploitation.

Server-side request forgery protections, applied to every request including each redirect hop:

- Only `http`/`https` URLs without embedded credentials; the public policy also restricts ports to 80, 443, 8080 and 8443.
- Host names are resolved and **every resolved address** is checked when the connection is made
  (this also defeats DNS rebinding). Loopback, private, link-local, carrier-grade NAT, multicast,
  reserved, and cloud metadata addresses (e.g. `169.254.169.254`) are refused, as are names like
  `localhost` and `*.internal`.
- Request budgets, timeouts, response-size and decompression limits.
- When Lighthouse runs on the server, Chrome is forced through a local proxy that applies the same rules.

The **server** always uses the strict policy unless `OSA_ALLOW_PRIVATE_TARGETS=true`. The **CLI**
allows private targets by default (auditing your own `localhost` is a common use); pass `--public-only`
to apply the strict policy.

Known limitations:

- One page per audit; it is not a site crawler. Broken-link checks sample up to `maxLinks` links.
- Static checks read the HTML as served. Content rendered later by JavaScript is only seen by the
  Lighthouse-based checks.
- Automated accessibility checks find a subset of WCAG issues. A passing score is not a conformance claim.
- TLS checks report the certificate and negotiated protocol; they do not enumerate cipher suites.
- Dependency scanning needs a lockfile and only covers exact versions listed there.
- History is stored as JSON files on one machine; there is no multi-user account system.

See [SECURITY.md](SECURITY.md) for how to report a vulnerability.

## Development

```bash
npm ci
npm run dev            # API server (tsx watch) + Vite dev server with hot reload
npm run typecheck
npm run lint
npm run build
npm test               # unit + integration tests (needs a build for the CLI tests)
npx playwright install chromium
npm run test:e2e       # end-to-end, axe and responsive tests against the built app
npm run scan:secrets   # dependency-free secret scanner (add --history for git history)
```

## Contributing

Contributions are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) and the
[Code of Conduct](CODE_OF_CONDUCT.md). Good first contributions are new rules, better fixes in
existing recommendations, and false-positive reports with a reproducible URL or HTML snippet.

## Roadmap

Planned, not yet implemented:

- Multi-page crawling with per-site summaries
- Comparison between two audits (regressions and improvements)
- Publishing to npm and a container image
- SARIF output for GitHub code scanning
- More dependency ecosystems (pnpm and Yarn lockfiles, Poetry, Composer)
- Scheduled audits with notifications in the dashboard

## License

[MIT](LICENSE). Lighthouse (Apache-2.0) and axe-core (MPL-2.0) are optional dependencies and keep their own licenses.
