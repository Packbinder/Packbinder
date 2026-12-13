import { expect, test } from '@playwright/test';
import { expectAccessible } from './helpers';

test('accessibility helper refuses cross-origin frames instead of silently skipping them in legacy mode', async ({ page }) => {
  await page.route('http://axe-parent.test/**', route => route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><html lang="en"><title>Frame test</title><main><h1>Parent</h1><iframe title="External content" src="http://axe-child.test/"></iframe></main></html>',
  }));
  await page.route('http://axe-child.test/**', route => route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><html lang="en"><title>Child</title><main><h1>Child</h1></main></html>',
  }));
  await page.goto('http://axe-parent.test/');
  await expect(page.locator('iframe')).toBeVisible();
  await expect(expectAccessible(page)).rejects.toThrow('axe Legacy-Modus: fremde iframes');
});

test('accessibility helper allows same-origin frames and blank frames', async ({ page }) => {
  await page.route('http://axe-parent.test/**', route => route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><html lang="en"><title>Frame test</title><main><h1>Parent</h1><iframe title="Blank"></iframe><iframe title="Local" src="/child"></iframe></main></html>',
  }));
  // Eigene Kindseite ohne weitere Frames.
  await page.route('http://axe-parent.test/child', route => route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><html lang="en"><title>Child</title><main><h1>Child</h1></main></html>',
  }));
  await page.goto('http://axe-parent.test/');
  await expectAccessible(page);
});
