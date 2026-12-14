# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.1.0] - 2026-12-15

First public release.

### Added

- Audit engine with 71 rules: security (21), performance (16), SEO (15) and accessibility (19).
- Optional Lighthouse integration for Core Web Vitals (lab), Lighthouse category scores, rendered
  colour contrast and additional Lighthouse audits, with explicit "Not performed" results when Chrome
  is unavailable.
- SSRF-hardened networking: URL and port validation, connect-time DNS checks against private and
  reserved ranges, per-hop redirect validation, request budgets, size and decompression limits, and a
  guarded proxy for headless Chrome.
- CLI: `audit`, `history`, `report`, `deps` (OSV.dev), `rules`, `init`, `explain`, `serve`; text,
  JSON, Markdown and HTML output; `--fail-on` / `--min-score` thresholds with distinct exit codes.
- Web dashboard (React): new audit, live progress, scores, Core Web Vitals, filterable and searchable
  findings with evidence and fixes, history, rule catalogue, light and dark themes, responsive layout.
- REST API with optional bearer-token auth, rate limits, a bounded audit queue and file-based history.
- Self-contained HTML reports with a restrictive CSP.
- JSON configuration file to select categories, tune limits, disable rules or change severities.
- Composite GitHub Action with job summary and report artifact.
- Optional AI explanations of individual findings using the user's own Anthropic API key.
- Unit, integration, end-to-end, accessibility (axe) and responsive tests; CI workflow; secret scanner.

[Unreleased]: https://github.com/JEZDIH/opensite-audit/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/JEZDIH/opensite-audit/releases/tag/v0.1.0
