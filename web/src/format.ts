export function scoreTone(score: number | null): 'good' | 'mid' | 'poor' | 'na' {
  if (score === null) return 'na';
  return score >= 90 ? 'good' : score >= 50 ? 'mid' : 'poor';
}

export function scoreWord(score: number | null): string {
  if (score === null) return 'Not enough data';
  return score >= 90 ? 'Good' : score >= 50 ? 'Needs work' : 'Poor';
}

export const CATEGORY_LABEL: Record<string, string> = {
  security: 'Security',
  performance: 'Performance',
  seo: 'SEO',
  accessibility: 'Accessibility',
};

export const CATEGORY_BLURB: Record<string, string> = {
  security: 'HTTPS, TLS, security headers, CSP, cookies, CORS and mixed content.',
  performance: 'Core Web Vitals, compression, caching, render-blocking resources and images.',
  seo: 'Titles, meta tags, headings, canonical URLs, robots.txt, sitemaps and links.',
  accessibility: 'WCAG checks: text alternatives, labels, ARIA, keyboard access and contrast.',
};

export const STATUS_LABEL: Record<string, string> = {
  pass: 'Passed',
  fail: 'Failed',
  warn: 'Warning',
  info: 'Info',
  error: 'Not completed',
  skipped: 'Not performed',
};

export const STATUS_HELP: Record<string, string> = {
  pass: 'The check ran and found no problem.',
  fail: 'The check ran and found a problem.',
  warn: 'The check ran and found something worth reviewing.',
  info: 'The check ran and reports a fact without a verdict.',
  error: 'The check could not complete, so there is no verdict.',
  skipped: 'The check was not performed (not applicable, disabled, or needs Lighthouse).',
};

export const SEVERITY_LABEL: Record<string, string> = {
  critical: 'Critical',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
  info: 'Info',
};

export const SEVERITY_HELP: Record<string, string> = {
  critical: 'Exploitable or blocking. Fix immediately.',
  high: 'Significant risk or impact. Fix soon.',
  medium: 'Noticeable impact. Plan a fix.',
  low: 'Minor improvement.',
  info: 'No action required.',
};

export function formatDate(iso: string | null): string {
  if (!iso) return '—';
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
}

export function relativeTime(iso: string | null): string {
  if (!iso) return '';
  const diff = (Date.now() - new Date(iso).getTime()) / 1000;
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
  if (diff < 60) return rtf.format(-Math.round(diff), 'second');
  if (diff < 3600) return rtf.format(-Math.round(diff / 60), 'minute');
  if (diff < 86400) return rtf.format(-Math.round(diff / 3600), 'hour');
  return rtf.format(-Math.round(diff / 86400), 'day');
}

export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** Only http(s) links are rendered as anchors. */
export function safeHref(url: string): string | undefined {
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : undefined;
  } catch {
    return undefined;
  }
}
