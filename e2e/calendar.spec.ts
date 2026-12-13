import { expect, test } from '@playwright/test';
import { consoleErrors, expectAccessible, signIn } from './helpers';

// Release-Kalender (Spec Kalender §6): zwei Sets, die der Seed relativ zu seinem Tag anlegt; der Test nennt nur Namen, kein Datum.
test('calendar lists upcoming and recent sets, filters by game and links to the set', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page, 'katalog-b@example.test');
  await page.goto('/de/katalog');
  await page.getByRole('link', { name: 'Release-Kalender' }).click();
  await expect(page).toHaveURL(/\/de\/katalog\/kalender$/);
  const upcoming = page.getByRole('region', { name: 'Demnächst' });
  const recent = page.getByRole('region', { name: 'Zuletzt erschienen' });
  await expect(upcoming).toContainText('Kalender Demnächst');
  await expect(recent).toContainText('Kalender Zuletzt');
  // Das Probeset von 2024 liegt außerhalb der 60 Tage.
  await expect(page.getByText('Probeset')).toHaveCount(0);
  await expect(page.getByText('Nur Sets mit bekanntem Datum aus den Quellen; Sealed-Termine fehlen.')).toBeVisible();
  await expectAccessible(page);
  await page.getByLabel('Spiel').selectOption({ label: 'Demo' });
  await page.getByRole('button', { name: 'Anwenden' }).click();
  await expect(page).toHaveURL(/spiel=demo-game/);
  await expect(page.getByRole('region', { name: 'Demnächst' })).toContainText('Kalender Demnächst');
  await page.getByRole('link', { name: /Kalender Zuletzt/ }).click();
  await expect(page).toHaveURL(/\/de\/katalog\/demo-game\/set\//);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Kalender Zuletzt');
  await page.goto('/en/catalog/calendar');
  await expect(page.getByRole('region', { name: 'Coming soon' })).toContainText('Kalender Demnächst');
  expect(errors).toEqual([]);
});
