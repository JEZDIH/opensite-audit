# GitHub Action and CI

## GitHub Action

The repository root contains a composite action. It installs and builds OpenSite Audit on the runner,
audits one URL, writes reports, adds the Markdown summary to the job summary and (by default) uploads
the reports as an artifact named `opensite-audit-report`.

```yaml
name: Site audit
on:
  push:
    branches: [main]
  schedule:
    - cron: '0 6 * * 1'   # every Monday

permissions:
  contents: read

jobs:
  audit:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4          # only needed if you use a config file from the repo
      - uses: JEZDIH/opensite-audit@v0.1.0
        id: audit
        with:
          url: https://staging.example.com/
          categories: security,seo,accessibility
          fail-on: high
          config: opensite-audit.config.json
      - run: echo "Overall score ${{ steps.audit.outputs.overall-score }}"
```

### Inputs

| Input | Default | Description |
| --- | --- | --- |
| `url` | (required) | Page to audit |
| `categories` | all | Comma-separated categories |
| `fail-on` | none | Fail when a check fails at this severity or higher |
| `min-score` | none | Fail when the overall score is lower |
| `lighthouse` | `auto` | `auto`, `on` or `off`. GitHub-hosted Ubuntu runners include Chrome |
| `form-factor` | `mobile` | Lighthouse emulation |
| `config` | none | Path to a config file in your repository |
| `public-only` | `true` | Refuse private/loopback targets. Set `false` to audit a server started earlier in the job on `localhost` |
| `output-dir` | `opensite-audit-report` | Where reports are written |
| `upload-artifact` | `true` | Upload the reports |
| `node-version` | `22` | Node.js version for the auditor |

### Outputs

`overall-score`, `exit-code` (see [cli.md](cli.md#exit-codes)) and `report-dir`.

Inputs are passed to the CLI as environment variables and an argument array, never interpolated into
shell code.

### Auditing a preview build in the same job

```yaml
      - run: npm ci && npm run build && (npx serve -l 3000 dist &) && sleep 3
      - uses: JEZDIH/opensite-audit@v0.1.0
        with:
          url: http://127.0.0.1:3000/
          public-only: 'false'
          fail-on: high
```

## Other CI systems

Build from source and call the CLI; it exits non-zero when thresholds fail.

```bash
git clone --depth 1 --branch v0.1.0 https://github.com/JEZDIH/opensite-audit.git /tmp/osa
(cd /tmp/osa && npm ci && npm run build:node)
node /tmp/osa/dist/cli/index.js audit "$SITE_URL" --public-only --no-history \
  --json report.json --html report.html --fail-on high
```
