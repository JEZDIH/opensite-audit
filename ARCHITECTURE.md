# Architecture

OpenSite Audit is one TypeScript package with four entry points that share a single audit engine:

```
             ┌────────────┐   ┌──────────────────────┐   ┌──────────────┐
             │ CLI        │   │ Fastify server       │   │ GitHub Action│
             │ src/cli    │   │ src/server + web/    │   │ action.yml   │
             └─────┬──────┘   └──────────┬───────────┘   └──────┬───────┘
                   │  LOCAL_POLICY       │ PUBLIC_POLICY         │ CLI
                   ▼                     ▼                       ▼
             ┌─────────────────────────────────────────────────────────┐
             │ runAudit()  src/core/audit.ts                           │
             │  1. validate URL against the network policy             │
             │  2. fetch the page (SSRF-guarded HttpClient)            │
             │  3. optionally run Lighthouse (headless Chrome          │
             │     behind a guarded proxy)                             │
             │  4. run rules with bounded concurrency                  │
             │  5. score categories, assemble AuditResult              │
             └───────┬───────────────────────┬─────────────────────────┘
                     ▼                       ▼
           src/report (HTML/MD/text)   src/history (JSON files)
```

The library entry point `src/index.ts` exports `runAudit`, the policies, rule catalogue, report
renderers and types, so the engine can be embedded without the CLI or server.

## Audit flow

1. **Validation.** `normalizeUrlInput` and `validateUrl` (`src/core/net/ssrf.ts`) accept only
   `http`/`https` URLs without credentials, within length limits, on allowed ports, and reject
   blocked host names (for example `localhost`, `*.internal`, metadata host names) and literal
   IP addresses outside public unicast ranges.
2. **Fetching.** `HttpClient` (`src/core/net/http.ts`) uses an undici `Agent` whose DNS `lookup` is
   replaced by `createGuardedLookup`: every address a name resolves to is checked when the socket
   connects, so a name cannot pass validation and later resolve to an internal address (DNS rebinding).
   Redirects are followed manually and each hop is validated again. The client enforces a request
   budget, timeouts, a maximum body size and a decompression limit, and caches GETs so several rules
   can share one response.
3. **Lighthouse.** `src/core/lighthouse.ts` loads Lighthouse and chrome-launcher lazily (they are
   optional dependencies). Under the public policy Chrome is launched with `--proxy-server` pointing
   at `startGuardedProxy` (`src/core/net/proxy.ts`), a local HTTP/CONNECT proxy that applies the same
   address checks to every browser request, with QUIC disabled so traffic cannot bypass it.
4. **Rules.** Each rule receives a `RuleContext` (URL, parsed page, HTTP client, options, network
   policy, Lighthouse run or the reason it is missing, logger, and a per-audit memo for shared work
   such as TLS inspection or `robots.txt`). A rule that throws becomes an `error` finding; the audit
   continues.
5. **Scoring.** `src/core/scoring.ts`. See the README for the formula. Lighthouse category scores are
   attached to the category but never mixed into it.

A page that cannot be loaded produces a result with `fatalError` set rather than an exception, so the
CLI, server and history treat it uniformly.

## Rules

Rules live in `src/core/checks/<category>/` and are registered in `src/core/checks/index.ts`.

```ts
export const nosniffRule = defineRule({
  id: 'security/x-content-type-options',   // stable id: users reference it in configs
  category: 'security',
  title: 'X-Content-Type-Options: nosniff',
  description: 'Prevents browsers from MIME-sniffing responses into executable types…',
  severity: 'medium',                        // severity of a failure (configurable per user)
  recommendation: 'Send `X-Content-Type-Options: nosniff` on all responses.',
  references: ['https://developer.mozilla.org/…'],
  run(ctx) {
    const value = mainHeader(ctx, 'x-content-type-options');
    if (value?.trim().toLowerCase() === 'nosniff') return pass('X-Content-Type-Options is set to nosniff.');
    return fail(value ? `Invalid value "${value}".` : 'X-Content-Type-Options header is missing.');
  },
});
```

`run` returns one outcome or several (for example one per cookie) using `pass`, `fail`, `warn`,
`info` or `skip`. Outcomes can override the title, severity and recommendation and attach evidence.
Use `skip` with a reason whenever the check cannot be decided (for example, Lighthouse is unavailable);
never guess a verdict.

### Adding a rule

1. Write it in the right category file, using only data from `ctx` (the page, `ctx.http`, memoised helpers in `checks/shared.ts`).
2. Register it in `src/core/checks/index.ts`.
3. Add unit tests in `test/unit/rules.test.ts` with HTML or header snippets that pass and fail.
4. If it needs network behaviour, extend the fixture site in `test/fixtures/site.ts` and assert on it in `test/integration/audit.test.ts`.
5. Regenerate `docs/rules.md` with `npm run build && node scripts/generate-rules-doc.mjs`.

## Server

`src/server/app.ts` builds the Fastify instance: helmet (strict CSP for the dashboard), global and
per-route rate limits, optional bearer-token auth (constant-time comparison), zod validation of
every body and query, and an error handler that maps domain errors to stable error codes.
`AuditQueue` (`src/server/queue.ts`) runs audits in-process with a concurrency limit and a bounded
queue; finished results are written to `HistoryStore` and the in-memory job record expires after
ten minutes. `src/server/env.ts` validates configuration at startup.

## History

`src/history/store.ts` writes each result to `<dataDir>/audits/<uuid>.json` and maintains
`index.json` with summaries. Writes are atomic (temporary file and rename) and serialised; ids must
be UUIDs, so request parameters can never become arbitrary paths. The oldest entries are pruned
beyond `OSA_HISTORY_LIMIT`.

## Reports

`src/report/html.ts` produces a single HTML file with inline CSS and no JavaScript, protected by its
own CSP meta tag. Every value that comes from the audited site is escaped (`src/report/escape.ts`),
links are restricted to `http(s)`, and terminal output strips control characters.

## Dashboard

`web/` is a React 19 single-page app built by Vite into `dist/web` and served by the same server.
It uses a minimal History-API router, polls running audits, keeps the optional API token in
`sessionStorage`, and has no third-party runtime requests (no web fonts, analytics or CDNs).

## Testing

| Layer | Location | Tooling |
| --- | --- | --- |
| Unit | `test/unit` | Vitest: parsers, SSRF validation, rules on HTML snippets, scoring, reports, config, history, OSV parsing |
| Integration | `test/integration` | Vitest: full audits against the local fixture site, network guards, guarded proxy, API via `fastify.inject`, the built CLI |
| End-to-end | `e2e` | Playwright with axe-core: dashboard flows, WCAG checks in both themes, mobile layout |

The fixture site (`test/fixtures/site.ts`) serves deliberately good and bad pages; tests assert on
what it really serves rather than on mocked results.
