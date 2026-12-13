import { test, type Page } from '@playwright/test';

/** Die vergänglichen Assistenten- und Passkey-Zustände vor ihrem nächsten Testschritt festhalten. */
export async function captureDesignVariants(page: Page, name: string) {
  const viewport = page.viewportSize();
  const mode = await page.locator('html').getAttribute('data-mode');
  for (const width of [1440, 390]) for (const variant of ['light', 'dark']) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await page.evaluate(value => { document.documentElement.dataset.mode = value; }, variant);
    await page.evaluate(() => document.fonts.ready);
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    await page.setViewportSize({ width, height: Math.max(height, width === 390 ? 844 : 900) });
    await page.screenshot({ path: test.info().outputPath(`${name}-${width}-${variant}.png`), fullPage: true, animations: 'disabled' });
  }
  await page.evaluate(value => { if (value) document.documentElement.dataset.mode = value; else delete document.documentElement.dataset.mode; }, mode);
  if (viewport) await page.setViewportSize(viewport);
}
