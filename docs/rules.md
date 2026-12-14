# Rules

Generated from the rule catalogue (71 rules). Use a rule id in `opensite-audit.config.json` to turn it off or change its failure severity. Rules marked *Lighthouse* need Chrome; without it they are reported as *Not performed*.

## Security (21)

| Rule id | Title | Default severity | Notes |
| --- | --- | --- | --- |
| `security/https` | Page is served over HTTPS | critical |  |
| `security/http-redirect` | HTTP redirects to HTTPS | high |  |
| `security/tls-certificate` | TLS certificate is valid | critical |  |
| `security/tls-protocol` | Modern TLS protocol version | high |  |
| `security/hsts` | Strict-Transport-Security (HSTS) | high |  |
| `security/csp-present` | Content-Security-Policy is enforced | medium |  |
| `security/csp-script-src` | CSP restricts script execution | high |  |
| `security/csp-object-base` | CSP blocks plugins and <base> hijacking | medium |  |
| `security/clickjacking` | Framing is restricted (clickjacking) | medium |  |
| `security/x-content-type-options` | X-Content-Type-Options: nosniff | medium |  |
| `security/referrer-policy` | Referrer-Policy | low |  |
| `security/permissions-policy` | Permissions-Policy | low |  |
| `security/cross-origin-opener-policy` | Cross-Origin-Opener-Policy | low |  |
| `security/x-xss-protection` | Legacy X-XSS-Protection is not enabled | low |  |
| `security/server-disclosure` | Server software versions are not disclosed | low |  |
| `security/cookies` | Cookies use secure attributes | medium |  |
| `security/mixed-content` | No mixed content | high |  |
| `security/insecure-forms` | Forms submit over HTTPS | high |  |
| `security/cors` | CORS does not trust arbitrary origins | high |  |
| `security/subresource-integrity` | Third-party scripts use Subresource Integrity | low |  |
| `security/security-txt` | security.txt is published | low |  |

## Performance (16)

| Rule id | Title | Default severity | Notes |
| --- | --- | --- | --- |
| `performance/core-web-vitals` | Core Web Vitals (lab) | high | Lighthouse |
| `performance/response-time` | Fast document response | medium |  |
| `performance/redirects` | Minimal redirects | low |  |
| `performance/compression` | Text compression (HTML) | medium |  |
| `performance/asset-compression` | Text compression (scripts and styles) | medium |  |
| `performance/caching` | Static assets are cacheable | medium |  |
| `performance/render-blocking` | Few render-blocking resources | medium |  |
| `performance/minification` | Scripts and styles are minified | low |  |
| `performance/image-size` | Images are reasonably sized | medium |  |
| `performance/image-formats` | Modern image formats | low |  |
| `performance/image-dimensions` | Images have explicit dimensions | medium |  |
| `performance/image-lazy-loading` | Offscreen images are lazy-loaded | low |  |
| `performance/http2` | HTTP/2 or newer | low |  |
| `performance/dom-size` | Reasonable DOM size | low |  |
| `performance/inline-code` | Limited inline script and style | low |  |
| `performance/lighthouse-audits` | Lighthouse performance audits | medium | Lighthouse |

## SEO (15)

| Rule id | Title | Default severity | Notes |
| --- | --- | --- | --- |
| `seo/http-status` | Page returns a successful status | critical |  |
| `seo/title` | Descriptive page title | high |  |
| `seo/meta-description` | Meta description | medium |  |
| `seo/viewport` | Mobile viewport is configured | high |  |
| `seo/charset` | Character encoding is declared | low |  |
| `seo/h1` | Single, descriptive H1 | medium |  |
| `seo/indexability` | Page can be indexed | high |  |
| `seo/canonical` | Valid canonical URL | medium |  |
| `seo/robots-txt` | robots.txt is valid and allows crawling | high |  |
| `seo/sitemap` | XML sitemap | medium |  |
| `seo/open-graph` | Open Graph metadata | low |  |
| `seo/structured-data` | Structured data is valid | medium |  |
| `seo/hreflang` | Valid hreflang annotations | low |  |
| `seo/link-text` | Descriptive link text | low |  |
| `seo/broken-links` | No broken links | medium |  |

## Accessibility (19)

| Rule id | Title | Default severity | Notes |
| --- | --- | --- | --- |
| `accessibility/image-alt` | Images have text alternatives | high | WCAG 1.1.1 |
| `accessibility/color-contrast` | Text has sufficient color contrast | high | WCAG 1.4.3 |
| `accessibility/form-labels` | Form fields have labels | high | WCAG 1.3.1, 4.1.2 |
| `accessibility/button-name` | Buttons have accessible names | high | WCAG 4.1.2 |
| `accessibility/link-name` | Links have accessible names | high | WCAG 2.4.4, 4.1.2 |
| `accessibility/html-lang` | Page language is declared | medium | WCAG 3.1.1 |
| `accessibility/document-title` | Page has a title | medium | WCAG 2.4.2 |
| `accessibility/heading-order` | Headings follow a logical order | low | WCAG 1.3.1 |
| `accessibility/keyboard-access` | Clickable elements are keyboard accessible | high | WCAG 2.1.1 |
| `accessibility/positive-tabindex` | No positive tabindex | medium | WCAG 2.4.3 |
| `accessibility/bypass-blocks` | Skip link or main landmark | medium | WCAG 2.4.1 |
| `accessibility/aria-roles` | ARIA roles are valid | medium | WCAG 4.1.2 |
| `accessibility/aria-attributes` | ARIA attributes are valid | medium | WCAG 4.1.2 |
| `accessibility/aria-hidden-focus` | Hidden content is not focusable | medium | WCAG 4.1.2 |
| `accessibility/zoom` | Zooming is not disabled | high | WCAG 1.4.4 |
| `accessibility/frame-title` | Frames have titles | medium | WCAG 4.1.2 |
| `accessibility/media-autoplay` | No auto-playing audio | medium | WCAG 1.4.2 |
| `accessibility/duplicate-ids` | Element IDs are unique | low | WCAG 4.1.2 |
| `accessibility/lighthouse-audits` | Lighthouse accessibility audits | medium | Lighthouse |
