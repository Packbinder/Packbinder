import { expect, test } from '@playwright/test';
import { openAccountDeletion, ADMIN_EMAIL, consoleErrors, password, saveAccountLanguage, sessionStorageText, signIn } from './helpers';

// Entscheid Oliver 23.10.2026: Angemeldet gibt es keinen Umschalter im Kopf; die Sprache stellt man unter Einstellungen → Konto.
test('signed in: no language switch in the header; saving the account language leads to the same tab in that language', async ({ page }) => {
  await signIn(page);
  await page.goto('/de/bestand');
  await expect(page.getByRole('group', { name: 'Sprache' })).toHaveCount(0);
  await page.goto('/de/einstellungen/konto');
  await saveAccountLanguage(page, 'en');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Settings');
  await expect(page.getByRole('navigation', { name: 'Settings sections' }).getByRole('link', { name: 'Account' })).toHaveAttribute('aria-current', 'page');
  await page.goto('/en/collection');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Collection');
  await page.goto('/en/settings/account');
  await saveAccountLanguage(page, 'de');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Einstellungen');
});

// Ohne Anmeldung steht der Umschalter im Fuß.
test('switching language in the middle of a form keeps the entries, not the password', async ({ page }) => {
  await page.goto('/de/anmelden');
  await page.getByLabel('E-Mail').fill(ADMIN_EMAIL);
  await page.getByLabel('Passwort', { exact: true }).fill('nicht-gespeichert');
  await page.getByRole('link', { name: /^EN/ }).click();
  await expect(page).toHaveURL(/\/en\/sign-in$/);
  await expect(page.getByLabel('Email')).toHaveValue(ADMIN_EMAIL);
  await expect(page.getByLabel('Password', { exact: true })).toHaveValue('');
});

test('saving the account language keeps an unsaved entry in another form of the tab', async ({ page }) => {
  await signIn(page);
  await page.goto('/de/einstellungen/konto');
  await openAccountDeletion(page);
  await page.getByLabel('Zum Bestätigen „LÖSCHEN“ eintippen').fill('LÖSCHEN');
  await saveAccountLanguage(page, 'en');
  await openAccountDeletion(page);
  await expect(page.getByLabel('Type “DELETE” to confirm')).toHaveValue('LÖSCHEN');
  await page.reload();
  await openAccountDeletion(page);
  await expect(page.getByLabel('Type “DELETE” to confirm')).toHaveValue('');
  await saveAccountLanguage(page, 'de');
});

// Nachbesserung 1: ein angezeigtes Passwort (type=text) landet nie im sessionStorage, auch nicht beim Strg-Klick.
test('a shown password never reaches sessionStorage, neither on switch nor on ctrl-click', async ({ page }) => {
  await page.goto('/de/anmelden');
  await page.getByLabel('E-Mail').fill(ADMIN_EMAIL);
  await page.getByLabel('Passwort', { exact: true }).fill(password());
  await page.getByRole('button', { name: 'Passwort anzeigen' }).click();
  await expect(page.getByLabel('Passwort', { exact: true })).toHaveAttribute('type', 'text');
  const popup = page.context().waitForEvent('page');
  await page.getByRole('link', { name: /^EN/ }).click({ modifiers: ['ControlOrMeta'] });
  await (await popup).close();
  expect(await sessionStorageText(page)).not.toContain(password());
  await page.getByRole('link', { name: /^EN/ }).click();
  await expect(page).toHaveURL(/\/en\/sign-in$/);
  expect(await sessionStorageText(page)).not.toContain(password());
  await expect(page.getByLabel('Email')).toHaveValue(ADMIN_EMAIL);
  await expect(page.getByLabel('Password', { exact: true })).toHaveValue('');
});

// Nachbesserung 3: „Passwort vergessen“ hält die Eingabe über den Sprachwechsel.
test('forgot password keeps the email across a language switch', async ({ page }) => {
  await page.goto('/de/passwort-vergessen');
  await page.getByLabel('E-Mail').fill(ADMIN_EMAIL);
  await page.getByRole('link', { name: /^EN/ }).click();
  await expect(page).toHaveURL(/\/en\/forgot-password$/);
  await expect(page.getByLabel('Email')).toHaveValue(ADMIN_EMAIL);
  await page.getByRole('button', { name: 'Send link' }).click();
  await expect(page.getByRole('main').getByRole('status')).toContainText('If there is an account with this address');
});

test('the settings page renders the country list without console errors', async ({ page }) => {
  const errors = consoleErrors(page);
  await signIn(page);
  await page.goto('/en/settings/account');
  await expect(page.getByRole('combobox', { name: 'Country' })).toBeVisible();
  await page.waitForLoadState('networkidle');
  expect(errors).toEqual([]);
});
