# Security policy

## Supported versions

| Version | Supported |
| --- | --- |
| 0.1.x | Yes |

## Reporting a vulnerability

Please **do not open a public issue** for security problems. Report them privately through GitHub:
[Report a vulnerability](https://github.com/JEZDIH/opensite-audit/security/advisories/new)
(repository **Security** tab → **Report a vulnerability**).

Include the version, how to reproduce, and the impact you expect. This is a volunteer-maintained
project: you should get an acknowledgement within a week. Once a fix is released, the advisory will
be published with credit to you unless you prefer otherwise.

Particularly relevant reports:

- Ways to make the server request private, loopback, link-local or metadata addresses (SSRF),
  including via redirects, DNS tricks, IPv6 forms or the Lighthouse browser.
- Script execution or HTML injection in the dashboard or in HTML/Markdown reports from content on an audited site.
- Authentication bypass when `OSA_API_TOKEN` is set, or path traversal in history storage.
- Resource exhaustion that bypasses the configured limits.

## Scope and design

OpenSite Audit only performs passive checks (ordinary `GET`/`HEAD` requests). It must not be used,
and will not be extended, to exploit, fuzz or brute-force targets. Only audit sites you own or are
permitted to test.

Hardening built into the project is described in the README ("Security model and limitations") and in
[ARCHITECTURE.md](ARCHITECTURE.md). Operators should:

- set `OSA_API_TOKEN` before exposing the server to anyone else;
- keep `OSA_ALLOW_PRIVATE_TARGETS=false` on any shared or internet-facing server;
- run the service as an unprivileged user behind a TLS-terminating reverse proxy;
- keep dependencies updated (Dependabot is enabled for this repository).

## Secrets

Never commit API keys or tokens. `.env` files are ignored by git, and CI runs
`npm run scan:secrets` on every push. AI explanations use a key you provide at runtime; it is
read from the environment and never written to history, logs or reports.
