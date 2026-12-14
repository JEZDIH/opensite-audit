# Configuration

The CLI reads a JSON config file: `--config <file>`, or `opensite-audit.config.json` /
`.opensite-auditrc.json` in the working directory. Command-line flags override the file.
Unknown keys are rejected so typos are caught. The server takes per-audit options in the request body
(see [api.md](api.md)) and its own settings from environment variables (see [deployment.md](deployment.md)).

```json
{
  "categories": ["security", "performance", "seo", "accessibility"],
  "timeoutMs": 15000,
  "maxRequests": 250,
  "maxBodyBytes": 5242880,
  "maxRedirects": 5,
  "maxLinks": 50,
  "maxAssets": 20,
  "lighthouse": "auto",
  "formFactor": "mobile",
  "rules": {
    "security/coop": "off",
    "seo/hreflang": "off",
    "security/hsts": "critical"
  },
  "thresholds": { "failOn": "high", "minScore": 70 }
}
```

| Key | Type / range | Default | Description |
| --- | --- | --- | --- |
| `categories` | array of `security`, `performance`, `seo`, `accessibility` | all | Categories to audit |
| `timeoutMs` | 1000–120000 | 15000 | Timeout per HTTP request (Lighthouse has its own longer budget) |
| `maxRequests` | 10–2000 | 250 | Total HTTP requests one audit may make |
| `maxBodyBytes` | 65536–52428800 | 5242880 | Largest response body kept in memory; larger bodies are truncated |
| `maxRedirects` | 0–20 | 5 | Redirects followed per request; each hop is re-validated |
| `maxLinks` | 0–1000 | 50 | Links sampled for broken-link checks |
| `maxAssets` | 0–200 | 20 | Scripts, stylesheets and images sampled for compression, caching and size checks |
| `lighthouse` | `auto`, `on`, `off` | `auto` | `auto` runs Lighthouse when Chrome and the optional dependency are present |
| `formFactor` | `mobile`, `desktop` | `mobile` | Lighthouse device emulation |
| `rules` | `{ "<rule id>": "off" \| severity }` | `{}` | Disable a rule, or change the severity it reports when it fails |
| `thresholds.failOn` | severity | none | CLI exits 1 when a check fails at this severity or higher |
| `thresholds.minScore` | 0–100 | none | CLI exits 1 when the overall score is lower |

Severities: `critical`, `high`, `medium`, `low`, `info`. Rule ids are listed in [rules.md](rules.md)
and by `opensite-audit rules`.

A disabled rule appears in results as **Not performed** with the reason "Disabled by configuration",
so reports always show what was not checked.
