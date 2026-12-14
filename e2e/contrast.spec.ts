import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

// Runs axe colour-contrast checks on every page in both themes (the other specs use the default theme).
for (const theme of ['light', 'dark'] as const) {
  test(`colour contrast passes in the ${theme} theme`, async ({ page }) => {
    await page.goto('/');
    await page.evaluate((t) => localStorage.setItem('osa-theme', t), theme);
    const created = await page.evaluate(() =>
      fetch('/api/audits', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: 'http://127.0.0.1:4010/bad' }) }).then((r) => r.json() as Promise<{ id: string }>),
    );
    const paths = ['/', '/history', '/rules', `/audits/${created.id}`];
    for (const path of paths) {
      await page.goto(path);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      if (path.startsWith('/audits/')) await expect(page.getByRole('heading', { name: 'Findings' })).toBeVisible({ timeout: 45_000 });
      else await page.waitForLoadState('networkidle');
      const results = await new AxeBuilder({ page }).withRules(['color-contrast']).analyze();
      expect(results.violations.flatMap((v) => v.nodes.map((n) => `${path}: ${n.target.join(' ')}`))).toEqual([]);
    }
  });
}
