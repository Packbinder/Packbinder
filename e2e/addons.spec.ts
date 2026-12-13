import { expect, test } from '@playwright/test';
import { consoleErrors, expectAccessible, signIn } from './helpers';

// M5c2 (Plan M5, C3): v0.1 liefert keine Addons; der Tab Addons der Einstellungen (Entscheid Oliver 23.10.2026) zeigt den
// leeren Zustand mit dem Link „Ideen und Wünsche“. Die alten Adressen leiten dauerhaft um.

test('addons tab: empty state with the ideas link at 360 px; an unknown addon page is 404; old addresses redirect', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 360, height: 740 });
  await signIn(page, 'neu@example.test');
  const old = await page.request.get('/de/addons', { maxRedirects: 0 });
  expect(old.status()).toBe(308);
  expect(old.headers().location).toBe('/de/einstellungen/addons');
  await page.goto('/de/addons');
  await expect(page).toHaveURL(/\/de\/einstellungen\/addons$/);
  await expect(page.getByRole('navigation', { name: 'Bereiche der Einstellungen' }).getByRole('link', { name: 'Addons' })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('heading', { name: 'Noch keine Addons' })).toBeVisible();
  const ideas = page.getByRole('link', { name: 'Ideen und Wünsche' });
  await expect(ideas).toHaveAttribute('href', 'https://github.com/frankfurth/packbinder/discussions');
  await expect(ideas).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(page.getByRole('switch')).toHaveCount(0);
  await expectAccessible(page);
  await page.goto('/en/settings/addons');
  await expect(page.getByRole('heading', { name: 'No add-ons yet' })).toBeVisible();
  const response = await page.goto('/de/einstellungen/addons/test/test');
  expect(response?.status()).toBe(404);
  const moved = await page.request.get('/en/addons/test/test', { maxRedirects: 0 });
  expect(moved.status()).toBe(308);
  expect(moved.headers().location).toBe('/en/settings/addons/test/test');
  expect(errors.filter(e => !/404/.test(e))).toEqual([]);
});
