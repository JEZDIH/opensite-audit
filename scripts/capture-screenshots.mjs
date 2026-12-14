#!/usr/bin/env node
// Captures the README screenshots from a *running* OpenSite Audit server by auditing real sites.
//   OSA_URL=http://127.0.0.1:8787 PW_CHANNEL=chrome node scripts/capture-screenshots.mjs https://www.w3.org/ https://example.com/
// Nothing is mocked: the images show whatever the audits actually found at capture time.
import { mkdirSync } from 'node:fs';
import { chromium } from '@playwright/test';

const base = process.env.OSA_URL ?? 'http://127.0.0.1:8787';
const targets = process.argv.slice(2);
if (targets.length === 0) {
  console.error('Usage: node scripts/capture-screenshots.mjs <url> [more urls…]');
  process.exit(2);
}
const out = 'docs/screenshots';
mkdirSync(out, { recursive: true });

const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1, colorScheme: 'light' });
const page = await context.newPage();

async function audit(url) {
  const res = await page.request.post(`${base}/api/audits`, { data: { url } });
  if (res.status() !== 202) throw new Error(`Could not start audit of ${url}: ${res.status()} ${await res.text()}`);
  const { id } = await res.json();
  for (let i = 0; i < 240; i++) {
    const job = await (await page.request.get(`${base}/api/audits/${id}`)).json();
    if (job.status === 'completed' || job.status === 'failed') return id;
    await page.waitForTimeout(1000);
  }
  throw new Error(`Audit of ${url} timed out`);
}

const ids = [];
for (const url of targets) ids.push(await audit(url));
const main = ids[0];

await page.goto(`${base}/`);
await page.waitForLoadState('networkidle');
await page.screenshot({ path: `${out}/new-audit.png` });

await page.goto(`${base}/audits/${main}`);
await page.getByRole('heading', { name: 'Findings' }).waitFor();
await page.screenshot({ path: `${out}/audit-overview.png` });

await page.evaluate(() => localStorage.setItem('osa-theme', 'dark'));
await page.reload();
await page.getByRole('heading', { name: 'Findings' }).waitFor();
const first = page.locator('.finding-head').first();
await first.click();
await first.scrollIntoViewIfNeeded();
await page.waitForTimeout(500);
await page.screenshot({ path: `${out}/finding-detail-dark.png` });

await page.evaluate(() => localStorage.setItem('osa-theme', 'light'));
await page.goto(`${base}/history`);
await page.waitForLoadState('networkidle');
await page.screenshot({ path: `${out}/history.png` });

const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: 'light' });
const m = await mobile.newPage();
await m.goto(`${base}/audits/${main}`);
await m.getByRole('heading', { name: 'Findings' }).waitFor();
await m.screenshot({ path: `${out}/mobile.png` });

await browser.close();
console.log(`Saved screenshots for audit ${main} to ${out}/`);
