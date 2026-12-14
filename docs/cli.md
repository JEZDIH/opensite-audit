# CLI reference

After `npm run build`, run the CLI with `node dist/cli/index.js`, or `npm link` once to get an
`opensite-audit` command. `opensite-audit <command> --help` prints the options shown here.

## `audit <url>`

Audits one page. `https://` is assumed when the URL has no scheme.

| Option | Description |
| --- | --- |
| `-c, --categories <list>` | Comma-separated: `security,performance,seo,accessibility` (default: all) |
| `-f, --format <format>` | Output to stdout: `text` (default), `json` or `markdown` |
| `--json <file>` / `--html <file>` / `--markdown <file>` | Also write reports to files |
| `--config <file>` | JSON config file (default: `./opensite-audit.config.json` if present) |
| `--lighthouse <mode>` | `auto` (default: run if Chrome is found), `on` (add a note to the result if Chrome is unavailable), `off` |
| `--form-factor <type>` | Lighthouse emulation: `mobile` (default) or `desktop` |
| `--max-links <n>` | Links to check for broken-link detection (default 50; 0 disables) |
| `--timeout <ms>` | Per-request timeout (default 15000) |
| `--fail-on <severity>` | Exit 1 if any check **fails** at this severity or higher |
| `--min-score <n>` | Exit 1 if the overall score is below `n` |
| `--public-only` | Refuse private, loopback and link-local targets and non-standard ports (the server's policy) |
| `--no-history` | Do not save the result to local history |
| `-v, --verbose` | Show fixes and evidence for each issue; log progress to stderr |
| `--no-color` | Disable colours (also respected: `NO_COLOR`) |

Results are saved to `~/.opensite-audit` (or `OSA_DATA_DIR`) unless `--no-history` is given.

### Exit codes

| Code | Meaning |
| --- | --- |
| 0 | Completed; thresholds passed |
| 1 | A threshold (`--fail-on`, `--min-score`, or `thresholds` in the config) failed |
| 2 | Usage error: invalid arguments or config, invalid or blocked URL |
| 3 | The audit could not run, e.g. the site was unreachable |

## `history`

Lists saved audits. Options: `-n, --limit <n>` (default 20), `--url <text>` (substring filter), `--json`.

## `report <id>`

Re-renders a saved audit. Options: `-f, --format text|json|markdown|html`, `-o, --output <file>`, `--no-color`.

## `deps [path]`

Reads lockfiles in `path` (default `.`) and queries [OSV.dev](https://osv.dev) for known
vulnerabilities in the exact versions listed. Supported files: `package-lock.json`,
`npm-shrinkwrap.json`, `requirements.txt` (only `==` pins), `Cargo.lock`, `go.sum`.
Package names and versions are sent to the public OSV API; nothing else is.

Options: `--json`, `--fail-on <severity>` (exit 1 when a vulnerability at or above that severity is found).

## `rules`

Lists every rule id with its default severity. `--json` for machine-readable output.

## `init`

Writes `opensite-audit.config.json` with the defaults to the current directory. `--force` overwrites.

## `explain <auditId> <findingId>`

Prints an AI explanation of one finding from a saved audit. Requires `OSA_AI_API_KEY` or
`ANTHROPIC_API_KEY`. See the README section on AI explanations for what is sent.

## `serve`

Starts the API and dashboard; equivalent to `npm start`. Options: `-p, --port`, `--host`.
All other settings come from environment variables (see [deployment.md](deployment.md)).

## Environment variables used by the CLI

| Variable | Purpose |
| --- | --- |
| `OSA_DATA_DIR` | History directory (default `~/.opensite-audit`) |
| `OSA_LOG_LEVEL` | Log level for `-v` progress logs |
| `CHROME_PATH` | Chrome/Chromium binary for Lighthouse |
| `OSA_AI_API_KEY` / `ANTHROPIC_API_KEY` | Enables `explain` |
| `OSA_AI_MODEL` | Model for `explain` (default `claude-opus-5-5`) |
| `NO_COLOR` | Disable colours |
