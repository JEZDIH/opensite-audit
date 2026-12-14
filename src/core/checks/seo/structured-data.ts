import { defineRule, ev, evidenceList, fail, info, pass, warn } from '../../rule.js';

/** Minimal required properties for common schema.org types, per Google's rich result docs. */
const REQUIRED: Record<string, string[]> = {
  Article: ['headline'],
  NewsArticle: ['headline'],
  BlogPosting: ['headline'],
  Product: ['name'],
  Organization: ['name'],
  LocalBusiness: ['name', 'address'],
  Person: ['name'],
  Event: ['name', 'startDate', 'location'],
  BreadcrumbList: ['itemListElement'],
  FAQPage: ['mainEntity'],
  Recipe: ['name', 'image'],
  WebSite: ['name'],
  JobPosting: ['title', 'datePosted', 'description', 'hiringOrganization'],
  Review: ['itemReviewed', 'author'],
  VideoObject: ['name', 'thumbnailUrl', 'uploadDate'],
  SoftwareApplication: ['name'],
};

type Json = Record<string, unknown>;

function collectNodes(value: unknown, out: Json[] = []): Json[] {
  if (Array.isArray(value)) value.forEach((v) => collectNodes(v, out));
  else if (value && typeof value === 'object') {
    const obj = value as Json;
    if ('@graph' in obj) collectNodes(obj['@graph'], out);
    if ('@type' in obj) out.push(obj);
  }
  return out;
}

export interface StructuredDataReport {
  blocks: number;
  parseErrors: string[];
  types: string[];
  problems: string[];
}

export function analyzeJsonLd(blocks: string[]): StructuredDataReport {
  const report: StructuredDataReport = { blocks: blocks.length, parseErrors: [], types: [], problems: [] };
  blocks.forEach((text, i) => {
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch (error) {
      report.parseErrors.push(`Block ${i + 1}: ${(error as Error).message}`);
      return;
    }
    const roots = Array.isArray(data) ? data : [data];
    for (const root of roots) {
      if (root && typeof root === 'object' && !('@context' in root) && !('@graph' in root)) {
        report.problems.push(`Block ${i + 1}: missing @context`);
      }
    }
    for (const node of collectNodes(data)) {
      const types = ([] as unknown[]).concat(node['@type']).map(String);
      for (const type of types) {
        report.types.push(type);
        const missing = (REQUIRED[type] ?? []).filter((prop) => node[prop] === undefined || node[prop] === '');
        if (missing.length) report.problems.push(`${type}: missing ${missing.join(', ')}`);
      }
    }
  });
  return report;
}

export const structuredDataRule = defineRule({
  id: 'seo/structured-data',
  category: 'seo',
  title: 'Structured data is valid',
  description: 'JSON-LD structured data makes pages eligible for rich results (ratings, breadcrumbs, FAQs...). Invalid JSON or missing required properties disqualify it.',
  severity: 'medium',
  recommendation: 'Fix JSON syntax errors and add the required properties for each type. Validate with https://validator.schema.org/ and Google\'s Rich Results Test.',
  references: ['https://developers.google.com/search/docs/appearance/structured-data/intro-structured-data', 'https://validator.schema.org/'],
  run(ctx) {
    const { $ } = ctx.page;
    const blocks = $('script[type="application/ld+json" i]').toArray().map((el) => $(el).text());
    const microdata = $('[itemscope][itemtype]').length;
    if (blocks.length === 0) {
      return microdata
        ? info(`No JSON-LD; ${microdata} microdata item(s) found (microdata is not validated).`)
        : info('No structured data found. Consider adding JSON-LD for your content type (e.g. Organization, Article, Product).');
    }
    const report = analyzeJsonLd(blocks);
    const evidence = [ev('JSON-LD blocks', report.blocks), ev('Types', [...new Set(report.types)].join(', ') || null)];
    if (report.parseErrors.length) return fail(`${report.parseErrors.length} JSON-LD block(s) contain invalid JSON.`, { evidence: [...evidence, ...evidenceList('Error', report.parseErrors)] });
    if (report.problems.length) return warn(`${report.problems.length} structured data problem(s).`, { evidence: [...evidence, ...evidenceList('Problem', report.problems)] });
    return pass(`${report.blocks} JSON-LD block(s) parsed; required properties present for known types.`, { evidence });
  },
});
