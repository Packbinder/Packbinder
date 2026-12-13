import { expect, test } from '@playwright/test';
import { ADMIN_EMAIL, password, signIn } from './helpers';

// Review Focus 2: Die Sitzung läuft während einer Server Action ab. Weiterleitung zur Anmeldung, Eingaben bleiben.
test('an expired session on save leads to sign-in and back, with the entries kept', async ({ page, context }) => {
  await signIn(page);
  await page.goto('/de/einstellungen/konto');
  await page.getByRole('combobox', { name: 'Land' }).selectOption('AT');
  await context.clearCookies();
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(page).toHaveURL(/\/de\/anmelden\?next=%2Fde%2Feinstellungen%2Fkonto&expired=1$/);
  await expect(page.getByText('Deine Sitzung ist abgelaufen.')).toBeVisible();
  await page.getByLabel('E-Mail').fill(ADMIN_EMAIL);
  await page.getByLabel('Passwort', { exact: true }).fill(password());
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await expect(page).toHaveURL(/\/de\/einstellungen\/konto$/);
  await expect(page.getByRole('combobox', { name: 'Land' })).toHaveValue('AT');
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Gespeichert.' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('combobox', { name: 'Land' })).toHaveValue('AT');
  await page.getByRole('combobox', { name: 'Land' }).selectOption('DE');
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Gespeichert.' })).toBeVisible();
});
