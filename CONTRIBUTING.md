# Contributing to OpenSite Audit

Thanks for helping! Bug reports, false-positive reports, new rules, documentation and dashboard
improvements are all welcome. By participating you agree to the [Code of Conduct](CODE_OF_CONDUCT.md).

## Ground rules

- **Checks stay passive.** A rule may read responses to ordinary `GET`/`HEAD` requests. It must not
  send payloads, attempt logins, fuzz parameters, or make state-changing requests.
- **No invented results.** If a check cannot decide, return `skip(...)` with the reason. Do not
  estimate metrics or fall back to a default verdict.
- **All network access goes through `ctx.http`** (or `inspectTls`), so SSRF protections and limits apply.
- **Escape everything from audited sites** in any new output format.
- Never commit secrets, real tokens, or private URLs, including in tests and screenshots.

## Development setup

Requirements: Node.js 22.19+ and npm. Chrome is optional (Lighthouse).

```bash
git clone https://github.com/JEZDIH/opensite-audit.git
cd opensite-audit
npm ci
npm run dev          # API on :8787 with reload, dashboard on Vite's dev server
```

Useful scripts:

| Script | What it does |
| --- | --- |
| `npm run typecheck` | TypeScript for the engine, tests, dashboard and e2e specs |
| `npm run lint` | ESLint |
| `npm run build` | Compiles to `dist/` and builds the dashboard into `dist/web` |
| `npm test` | Unit and integration tests (build first: the CLI tests run `dist/cli/index.js`) |
| `npm run test:e2e` | Playwright tests against the built app (`npx playwright install chromium` once, or set `PW_CHANNEL=chrome` to use an installed Chrome) |
| `npm run scan:secrets` | Secret scanner (`-- --history` to include git history) |
| `npm run check` | typecheck + lint + build + tests |

## Adding or changing a rule

See "Adding a rule" in [ARCHITECTURE.md](ARCHITECTURE.md). Every rule needs tests that cover at least
one passing and one failing case, a plain-language `description`, an actionable `recommendation`, and
a reference to a spec or well-known guide. Rule ids are part of the public configuration format: do
not rename existing ids without a deprecation note in the changelog.

## Pull requests

1. Fork and create a branch from `main`.
2. Keep changes focused; one feature or fix per pull request.
3. Run `npm run check` (and `npm run test:e2e` for dashboard changes).
4. Update docs and add a line to `CHANGELOG.md` under **Unreleased**.
5. Fill in the pull request template.

Commit messages: an imperative summary line (for example "Add HSTS preload check"), optionally
followed by a body explaining why.

## Reporting bugs and false positives

Use the issue templates. For a wrong result, include the rule id and either a public URL or the
minimal HTML/headers that reproduce it. Report security issues privately; see [SECURITY.md](SECURITY.md).

## License

By contributing you agree that your contributions are licensed under the [MIT License](LICENSE).
