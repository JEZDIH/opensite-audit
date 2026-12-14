import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const FIXTURE = 'http://127.0.0.1:4010';

async function expectNoSeriousA11yViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const serious = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
}

async function runAudit(page: Page, path: string, categories?: string[]) {
  await page.goto('/');
  await page.getByLabel('Page URL').fill(`${FIXTURE}${path}`);
  if (categories) {
    for (const name of ['Security', 'Performance', 'SEO', 'Accessibility']) {
      const box = page.getByRole('checkbox', { name });
      if (categories.includes(name) !== (await box.isChecked())) await box.click({ force: true });
    }
  }
  await page.getByRole('button', { name: 'Run audit' }).click();
  await expect(page).toHaveURL(/\/audits\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { name: 'Findings' })).toBeVisible({ timeout: 45_000 });
}

test('home page renders and is accessible', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Audit a website' })).toBeVisible();
  await expect(page.getByText(/Lighthouse is disabled on this server, so Core Web Vitals/)).toBeVisible();
  await expectNoSeriousA11yViolations(page);
});

test('validates input and shows blocked/invalid errors', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Run audit' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await page.getByLabel('Page URL').fill('ftp://example.com');
  await page.getByRole('button', { name: 'Run audit' }).click();
  await expect(page.getByRole('alert')).toContainText(/http/i);
});

test('runs an audit, filters and expands findings', async ({ page }) => {
  await runAudit(page, '/bad');
  await expect(page.getByRole('region', { name: 'Scores' })).toBeVisible();
  await expectNoSeriousA11yViolations(page);

  const filters = page.getByRole('group', { name: 'Filter by category' });
  await filters.getByRole('button', { name: /Security/ }).click();
  await expect(filters.getByRole('button', { name: /Security/ })).toHaveAttribute('aria-pressed', 'true');

  await page.getByLabel(/Search/i).first().fill('CORS');
  const cors = page.getByRole('button', { name: /CORS/i }).first();
  await expect(cors).toBeVisible();
  await cors.click();
  await expect(cors).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByText(/Access-Control-Allow-Origin/i).first()).toBeVisible();

  await page.getByLabel(/Search/i).first().fill('zzzz-no-such-finding');
  await expect(page.getByText('No matching findings')).toBeVisible();
});

test('history and rules pages work', async ({ page }) => {
  await runAudit(page, '/good', ['SEO']);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'History' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'History' })).toBeVisible();
  await expect(page.getByText(`${FIXTURE}/good`).first()).toBeVisible();
  await expectNoSeriousA11yViolations(page);

  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Rules' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Rules' })).toBeVisible();
  await page.getByLabel('Search rules').fill('hsts');
  await expect(page.getByText('security/hsts')).toBeVisible();
  await expectNoSeriousA11yViolations(page);
});

test('theme toggle switches and persists', async ({ page }) => {
  await page.goto('/');
  const before = await page.evaluate(() => document.documentElement.dataset.theme ?? '');
  await page.getByRole('button', { name: /Switch to (light|dark) theme/ }).click();
  const after = await page.evaluate(() => document.documentElement.dataset.theme);
  expect(after).not.toBe(before);
  await page.reload();
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe(after);
  await expectNoSeriousA11yViolations(page);
});

test('unknown audit shows a not-found state', async ({ page }) => {
  await page.goto('/audits/00000000-0000-4000-8000-000000000000');
  await expect(page.getByText(/not found/i).first()).toBeVisible();
});

test('layout has no horizontal overflow @responsive', async ({ page }) => {
  for (const path of ['/', '/history', '/rules']) {
    await page.goto(path);
    await page.waitForLoadState('networkidle');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, path).toBeLessThanOrEqual(0);
  }
  await runAudit(page, '/bad', ['Security', 'SEO']);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
