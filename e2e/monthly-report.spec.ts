import { expect, test } from '@playwright/test';
import { consoleErrors, expectAccessible, signIn } from './helpers';

// Monatsbericht per Mail (Spec Monatsbericht §4 Abnahme 5): Schalter im Tab Konto; Abmeldeseite mit gültigem Token. Konto `monatsbericht@` mit Bericht an und
// einem festen synthetischen Abmeldelink (src/core/e2e-seed.ts). Die Tests bauen in dieser Reihenfolge auf.
test.describe.configure({ mode: 'serial' });
const TOKEN = 'e2e-monthly-report-synthetic-token-00000001';
const LINK = `/de/monatsbericht/abmelden?token=${TOKEN}`;

test('the switch in the account tab saves off and on', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page, 'monatsbericht@example.test');
  await page.goto('/de/einstellungen/konto');
  const form = page.locator('#monthly-report');
  await expect(page.getByRole('heading', { name: 'Monatsbericht per Mail' })).toBeVisible();
  const toggle = form.getByRole('switch', { name: 'Monatsbericht per Mail senden' });
  await expect(toggle).toBeChecked();
  await toggle.click();
  await form.getByRole('button', { name: 'Monatsbericht speichern' }).click();
  await expect(form.getByRole('status')).toHaveText('Gespeichert.');
  await page.reload();
  await expect(page.locator('#monthly-report').getByRole('switch')).not.toBeChecked();
  await page.locator('#monthly-report').getByRole('switch').click();
  await page.locator('#monthly-report').getByRole('button', { name: 'Monatsbericht speichern' }).click();
  await expect(page.locator('#monthly-report').getByRole('status')).toHaveText('Gespeichert.');
  await expectAccessible(page);
  expect(errors).toEqual([]);
});

test('the unsubscribe page changes nothing until the button; then the link is used up', async ({ page, browser }) => {
  const errors = consoleErrors(page);
  // Ohne Sitzung, zweimal aufgerufen wie von einer Link-Vorschau: nur das Formular.
  for (let n = 0; n < 2; n++) {
    await page.goto(LINK);
    await expect(page.getByRole('heading', { name: 'Monatsbericht abbestellen' })).toBeVisible();
  }
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Monatsbericht abbestellen' }).click();
  await expect(page).toHaveURL(/\/de\/monatsbericht\/abmelden\?status=done$/);
  await expect(page.getByRole('heading', { name: 'Abgemeldet' })).toBeVisible();
  await expect(page.getByRole('status')).toHaveText('Du bekommst keinen Monatsbericht per Mail mehr.');
  // Derselbe Link noch einmal: ungültig.
  await page.goto(LINK);
  await page.getByRole('button', { name: 'Monatsbericht abbestellen' }).click();
  await expect(page.getByRole('heading', { name: 'Link ungültig' })).toBeVisible();
  expect(errors).toEqual([]);

  const signedIn = await browser.newPage();
  await signIn(signedIn, 'monatsbericht@example.test');
  await signedIn.goto('/de/einstellungen/konto');
  await expect(signedIn.locator('#monthly-report').getByRole('switch')).not.toBeChecked();
  await signedIn.close();
});
