import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { ADMIN_EMAIL, consoleErrors, expectAccessible, password } from './helpers';
import { captureDesignVariants } from './design-proof';

// Erststart mit geschlossener Registrierung (Plan M5, A1): das Formular erscheint, das erste Konto wird Admin.
test('first run: sign-in leads to registration, the first account becomes admin', async ({ page }) => {
  const errors = consoleErrors(page);
  // Länderliste ohne Hydrationsfehler: Node und Chromium liefern verschiedene Intl-Namen.
  await page.goto('/en/register');
  await expect(page.getByRole('combobox', { name: 'Country' })).toBeVisible();
  await page.waitForLoadState('networkidle');
  await page.goto('/de/anmelden');
  await expect(page).toHaveURL(/\/de\/registrieren$/);
  await expect(page.getByText('Dieses erste Konto wird Admin der Instanz.')).toBeVisible();
  await expectAccessible(page);
  // Einrichtungscode (Spec Erster Start §2): Der E2E-Start legt den Datenordner der App unter E2E_DATA_DIR/instance an.
  const dir = process.env.E2E_DATA_DIR;
  if (!dir) throw new Error('E2E_DATA_DIR fehlt: Datenordner mit setup-code');
  await expect(page.getByText('Steht im Log des Containers')).toBeVisible();
  await page.getByLabel('Name').fill('Admin');
  await page.getByLabel('E-Mail').fill(ADMIN_EMAIL);
  await page.getByLabel('Passwort', { exact: true }).fill(password());
  await page.getByRole('combobox', { name: 'Land' }).selectOption('DE');
  await page.getByRole('combobox', { name: 'Sprache' }).selectOption('de');
  await page.getByLabel('Einrichtungscode').fill('AAAA-AAAA-AAAA');
  await page.getByRole('button', { name: 'Konto anlegen' }).click();
  await expect(page.getByText('Der Einrichtungscode stimmt nicht.', { exact: false })).toBeVisible();
  await page.getByLabel('Einrichtungscode').fill(readFileSync(join(dir, 'instance', 'setup-code'), 'utf8').trim());
  await page.getByRole('button', { name: 'Konto anlegen' }).click();
  // Ersteinrichtung (Plan Preise T3.2, Spec §6): die App leitet den ersten Admin direkt in den Assistenten.
  await expect(page).toHaveURL(/\/de\/einrichtung$/);
  expect(errors).toEqual([]);
});

/**
 * Erste Admin-Anmeldung auf frischer Instanz (Plan Preise T3.4): der Assistent leitet zur Einrichtung; der Admin
 * schließt ihn mit Standards ab (Abbruch-Knopf), die App leitet zur Übersicht und ein zweiter Aufruf leitet wieder um.
 * Danach laufen alle weiteren E2E-Tests auf einer eingerichteten Instanz.
 */
test('setup wizard: the first admin cancels with the standards, the app never leads back', async ({ page }) => {
  const errors = consoleErrors(page);
  await expect(async () => {
    await page.goto('/de/anmelden');
    await page.getByLabel('E-Mail').fill(ADMIN_EMAIL);
    await page.getByLabel('Passwort', { exact: true }).fill(password());
    await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
    await expect(page).toHaveURL(/\/de\/einrichtung$/);
  }).toPass();
  // Alle fünf Schritte sichtbar; Währung: ohne eingeschaltete USD-Quelle nur EUR (Spec Preise §7.7), mobil zuerst (360 px).
  await page.setViewportSize({ width: 360, height: 740 });
  await expectAccessible(page);
  await expect(page.getByLabel('Währung')).toHaveValue('EUR');
  await expect(page.getByLabel('Währung').locator('option')).toHaveText(['Euro (EUR)']);
  await page.getByRole('button', { name: 'Weiter' }).click();
  await expect(page.getByText('Welche Spiele sollen eingeschaltet sein?')).toBeVisible();
  await expectAccessible(page);
  await captureDesignVariants(page, 'setup-games');
  await page.getByRole('button', { name: 'Weiter' }).click();
  await expect(page.getByText('Wie viel Preisdaten soll diese Instanz speichern?')).toBeVisible();
  await captureDesignVariants(page, 'setup-profile');
  // Jeder Schritt beginnt oben, auch wenn „Weiter“ unter dem Bildrand lag (Bildschirm-Prüfung).
  await page.setViewportSize({ width: 382, height: 580 });
  await page.getByRole('button', { name: 'Weiter' }).click();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  await page.getByRole('button', { name: 'Zurück' }).click();
  await page.setViewportSize({ width: 360, height: 740 });
  await page.getByRole('button', { name: 'Weiter' }).click();
  await expect(page.getByText('Besucher können selbst ein Konto anlegen.')).toBeVisible();
  await page.getByRole('button', { name: 'Weiter' }).click();
  await expect(page.getByText('Nach dem Einrichten lädt der Katalog im Hintergrund')).toBeVisible();
  // Sicherungszeile (Spec Erster Start §3).
  await expect(page.getByText('Packbinder sichert nicht selbst.', { exact: false })).toBeVisible();
  // Abbruch mit Standards: nur Marker und Bootstrap, alle Einstellungen bleiben bei den Standards.
  await page.getByRole('button', { name: 'Mit Standards fortfahren' }).click();
  await expect(page).toHaveURL(/\/de$/);
  // Ein zweiter Aufruf leitet um, danach nie wieder.
  await page.goto('/de/einrichtung');
  await expect(page).toHaveURL(/\/de$/);
  expect(errors).toEqual([]);
});

// E2E-Testdaten (Plan M5, A4): Posten, Ordner, eigenes Produkt und Tagesstände über den echten Weg, die Einstellungen
// mit POST /api/restore (C1). Den Export legt der E2E-Start unter E2E_DATA_DIR an (scripts/e2e-data.sh).
test('the synthetic export is restored through the settings', async ({ page }) => {
  const dir = process.env.E2E_DATA_DIR;
  if (!dir) throw new Error('E2E_DATA_DIR fehlt: Ordner mit export.json aus scripts/e2e-data.sh');
  const errors = consoleErrors(page);
  await signIn(page);
  await page.goto('/de/einstellungen/daten');
  const restored = page.waitForResponse(res => res.url().endsWith('/api/restore') && res.request().method() === 'POST');
  await page.getByLabel('Wiederherstellen').setInputFiles(join(dir, 'export.json'));
  await page.getByRole('button', { name: 'Wiederherstellen', exact: true }).click();
  expect((await restored).status()).toBe(200);
  await expect(page.locator('form [role="status"]')).toHaveText('Wiederhergestellt. Dein Bestand ist wieder da.');
  await page.goto('/de');
  await expect(page.getByRole('heading', { name: 'Gesamtwert' })).toBeVisible();
  // Der E2E-Start setzt den Besitzbeginn danach auf die Testdaten (Wiederherstellen selbst setzt ihn auf jetzt, Spec Preise §2);
  // erst dann hat der Posten einen Preisverlauf.
  await expect(async () => {
    await page.goto('/de/bestand/karten');
    expect(await page.getByText('Verlauf', { exact: true }).count()).toBeGreaterThan(0);
  }).toPass({ timeout: 15_000 });
  expect(errors).toEqual([]);
});

/** Anmeldung als der E2E-Admin; die App zeigt die Übersicht (die Einrichtung ist abgeschlossen). */
async function signIn(page: Page) {
  await page.goto('/de/anmelden');
  await page.getByLabel('E-Mail').fill(ADMIN_EMAIL);
  await page.getByLabel('Passwort', { exact: true }).fill(password());
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await expect(page).toHaveURL(/\/de$/);
}
