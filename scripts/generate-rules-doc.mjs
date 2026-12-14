#!/usr/bin/env node
// Regenerates docs/rules.md from the built rule catalogue: `npm run build && node scripts/generate-rules-doc.mjs`.
import { writeFileSync } from 'node:fs';
import { ruleCatalog } from '../dist/index.js';

const LABEL = { security: 'Security', performance: 'Performance', seo: 'SEO', accessibility: 'Accessibility' };
const cell = (s) => String(s).replace(/\|/g, '\\|').replace(/\n/g, ' ');
const rules = ruleCatalog();
let md = `# Rules\n\nGenerated from the rule catalogue (${rules.length} rules). Use a rule id in \`opensite-audit.config.json\` to turn it off or change its failure severity. Rules marked *Lighthouse* need Chrome; without it they are reported as *Not performed*.\n`;
for (const cat of Object.keys(LABEL)) {
  const list = rules.filter((r) => r.category === cat);
  md += `\n## ${LABEL[cat]} (${list.length})\n\n| Rule id | Title | Default severity | Notes |\n| --- | --- | --- | --- |\n`;
  for (const r of list) {
    const notes = [r.source === 'lighthouse' ? 'Lighthouse' : '', r.wcag ? `WCAG ${r.wcag}` : ''].filter(Boolean).join(', ');
    md += `| \`${r.id}\` | ${cell(r.title)} | ${r.severity} | ${notes} |\n`;
  }
}
writeFileSync('docs/rules.md', md);
console.log(`Wrote docs/rules.md (${rules.length} rules)`);
