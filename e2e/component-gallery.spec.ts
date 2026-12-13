import { expect, test } from '@playwright/test';
import { expectAccessible, signIn } from './helpers';

const path = '/de/einstellungen/verwaltung/bausteine';
test('admin gallery opens dialog and popover and is accessible', async ({ page }) => {
  await signIn(page);
  await page.goto(path);
  await expect(page.getByRole('heading', { name: 'Bausteine', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Dialog öffnen', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Popover öffnen', exact: true }).click();
  await expect(page.getByText('Inhalt des Popovers', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expectAccessible(page);
});
test('non-admin cannot open the component gallery', async ({ page }) => {
  await signIn(page, 'neu@example.test');
  await page.goto(path);
  await expect(page).toHaveURL(path);
  await expect(page.locator('[data-gallery-id]')).toHaveCount(0);
});
