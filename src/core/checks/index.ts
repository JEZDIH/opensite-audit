import type { Rule } from '../rule.js';
import * as securityHeaders from './security/headers.js';
import * as securityTransport from './security/transport.js';
import { cookieRule } from './security/cookies.js';
import * as securityContent from './security/content.js';
import * as perf from './performance/static.js';
import * as seoPage from './seo/page.js';
import * as seoCrawl from './seo/crawl.js';
import { structuredDataRule } from './seo/structured-data.js';
import * as a11y from './accessibility/rules.js';
import { coreWebVitalsRule, lighthouseAuditsRule } from './lighthouse-rules.js';

/** Every built-in rule, in report order. Add new rules here (see CONTRIBUTING.md). */
export const BUILTIN_RULES: Rule[] = [
  // Security
  securityHeaders.httpsRule,
  securityHeaders.httpRedirectRule,
  securityTransport.certificateRule,
  securityTransport.tlsProtocolRule,
  securityHeaders.hstsRule,
  securityHeaders.cspPresentRule,
  securityHeaders.cspScriptRule,
  securityHeaders.cspObjectRule,
  securityHeaders.clickjackingRule,
  securityHeaders.nosniffRule,
  securityHeaders.referrerPolicyRule,
  securityHeaders.permissionsPolicyRule,
  securityHeaders.coopRule,
  securityHeaders.xssProtectionRule,
  securityHeaders.disclosureRule,
  cookieRule,
  securityContent.mixedContentRule,
  securityContent.insecureFormsRule,
  securityContent.corsRule,
  securityContent.sriRule,
  securityContent.securityTxtRule,
  // Performance
  coreWebVitalsRule,
  perf.responseTimeRule,
  perf.redirectChainRule,
  perf.compressionRule,
  perf.assetCompressionRule,
  perf.cachingRule,
  perf.renderBlockingRule,
  perf.minificationRule,
  perf.imageWeightRule,
  perf.imageFormatRule,
  perf.imageDimensionsRule,
  perf.lazyLoadingRule,
  perf.http2Rule,
  perf.domSizeRule,
  perf.inlineWeightRule,
  lighthouseAuditsRule('performance', 'performance'),
  // SEO
  seoPage.statusRule,
  seoPage.titleRule,
  seoPage.descriptionRule,
  seoPage.viewportRule,
  seoPage.charsetRule,
  seoPage.h1Rule,
  seoPage.robotsMetaRule,
  seoPage.canonicalRule,
  seoCrawl.robotsTxtRule,
  seoCrawl.sitemapRule,
  seoPage.openGraphRule,
  structuredDataRule,
  seoPage.hreflangRule,
  seoPage.linkTextRule,
  seoCrawl.brokenLinksRule,
  // Accessibility
  a11y.imageAltRule,
  a11y.colorContrastRule,
  a11y.formLabelsRule,
  a11y.buttonNameRule,
  a11y.linkNameRule,
  a11y.htmlLangRule,
  a11y.documentTitleRule,
  a11y.headingOrderRule,
  a11y.keyboardHandlersRule,
  a11y.tabindexRule,
  a11y.bypassBlocksRule,
  a11y.ariaRolesRule,
  a11y.ariaAttributesRule,
  a11y.ariaHiddenFocusRule,
  a11y.viewportZoomRule,
  a11y.iframeTitleRule,
  a11y.autoplayRule,
  a11y.duplicateIdRule,
  // Lighthouse audits that duplicate a static rule above are excluded to avoid double-reporting.
  lighthouseAuditsRule('accessibility', 'accessibility', [
    'color-contrast', 'image-alt', 'html-has-lang', 'html-lang-valid', 'document-title', 'label', 'button-name',
    'link-name', 'heading-order', 'duplicate-id-aria', 'aria-roles', 'aria-valid-attr', 'aria-valid-attr-value',
    'aria-hidden-focus', 'tabindex', 'bypass', 'landmark-one-main', 'meta-viewport', 'frame-title',
  ]),
];

export function ruleCatalog(rules: Rule[] = BUILTIN_RULES) {
  return rules.map(({ id, category, title, description, severity, recommendation, references, wcag, source }) => ({
    id,
    category,
    title,
    description,
    severity,
    recommendation,
    references,
    wcag: wcag ?? null,
    source: source ?? 'static',
  }));
}
