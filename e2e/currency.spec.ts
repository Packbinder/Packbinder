import { expect, test, type Page } from '@playwright/test';
import { consoleErrors, expectAccessible, signIn } from './helpers';

// Plan Preise T4.7a: Geld je Währung. Das Konto „waehrung“ wählt EUR und USD; ein englischer Posten mit Kaufpreis in USD zeigt EUR- und
// USD-Wert getrennt, die Übersicht hat je Währung einen Kopf und keine Summe über Währungen. Ein Konto nur mit EUR sieht kein USD.
// TCGCSV ist per Vorgabe aus; der Test schaltet es ein und am Ende wieder aus (andere Tests erwarten nur EUR).
const CURRENCY_EMAIL = 'waehrung@example.test';

// Verwaltung → Währungen (Spec Preise §7.7a): der Schalter heißt wie die Währung, darunter Herkunft und Rechtshinweis.
async function switchTcgcsv(page: Page, on: boolean) {
  await signIn(page);
  await page.goto('/de/einstellungen/verwaltung');
  const toggle = page.getByRole('switch', { name: 'US-Dollar (USD)' });
  const row = page.getByRole('listitem').filter({ has: toggle });
  await expect(row).toContainText('Preise aus TCGplayer für Demo');
  await expect(row).toContainText('ohne Lizenz');
  if ((await toggle.getAttribute('aria-checked')) !== String(on)) await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', String(on));
}

const footer = (page: Page) => page.locator('main').getByText(/^Preise: /);
const info = (page: Page) => page.getByRole('button', { name: 'Herkunft der Preise' });

async function signOut(page: Page) {
  await page.context().clearCookies();
}

test('EUR and USD: an English entry bought in USD shows both values apart, never a sum; an EUR-only account sees no USD', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await switchTcgcsv(page, true);
  try {
    await signOut(page);
    await signIn(page, CURRENCY_EMAIL);
    await page.goto('/de/einstellungen/konto');
    await page.getByLabel('Währung', { exact: true }).selectOption({ label: 'Euro (EUR) und US-Dollar (USD)' });
    await page.getByRole('button', { name: 'Speichern', exact: true }).first().click();
    await expect(page.getByLabel('Währung', { exact: true })).toHaveValue('EUR,USD');

    // Eintragen: Kaufpreis in USD; vorbelegt ist die Hauptwährung EUR.
    await page.goto('/de/hinzufuegen');
    await page.getByLabel('Set', { exact: true }).fill('sample');
    await page.getByLabel('Nummer').fill('1');
    await expect(page.getByRole('region', { name: 'Vorschau' })).toContainText('Probekarte 1');
    await expect(page.getByLabel('Sprache')).toHaveValue('en');
    const currency = page.getByLabel('Währung des Kaufpreises');
    await expect(currency).toHaveValue('EUR');
    await page.getByLabel('Kaufpreis je Stück').fill('12,00');
    await currency.selectOption('USD');
    await page.getByRole('button', { name: 'Speichern', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: 'gespeichert' })).toContainText('Probekarte 1 gespeichert');

    // Liste: Richtwert in EUR und USD je Zeile, Einstand 12,00 $, Differenz nur in USD.
    await page.goto('/de/bestand/karten');
    const row = page.getByRole('row').filter({ hasText: 'Probekarte 1' });
    const cells = row.getByRole('cell');
    // Spalten: Name, Menge, Einstand, Differenz, Richtwert (rechts außen), Aktionen.
    await expect(cells.nth(4)).toContainText(/\d+,\d{2}\s€/);
    await expect(cells.nth(4)).toContainText(/\d+,\d{2}\s\$/);
    // Beträge im Sichtschutz (Spec Privatmodus §3): die Zelle enthält daneben den Text für Screenreader.
    await expect(cells.nth(2).locator('[data-sensitive-value]')).toHaveText(/^12,00\s\$$/);
    await expect(cells.nth(3).locator('[data-sensitive-value]').first()).toHaveText(/^[+-]\d+,\d{2}\s\$$/);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/de/bestand/karten');
    await expect(page.locator('section[aria-labelledby="hero-total-USD"] dl')).toBeHidden();
    await expect(page.getByRole('main').locator('li').filter({ hasText: 'Probekarte 1' }).filter({ visible: true }).first()).toBeInViewport({ ratio: 0.2 });
    await page.setViewportSize({ width: 1280, height: 900 });
    // Quellenangabe (Spec Preise §7.7b): keine Quellennamen an Werten, ganz unten eine Zeile mit beiden Quellen und einem (i).
    await expect(page.getByRole('table')).not.toContainText(/Cardmarket|TCGplayer/);
    await expect(footer(page)).toHaveText('Preise: Cardmarket · TCGplayer');
    await info(page).focus();
    await page.keyboard.press('Enter');
    const popover = page.getByRole('dialog', { name: 'Herkunft der Preise' });
    for (const part of ['Euro (EUR)', 'Preisdaten: Cardmarket', 'US-Dollar (USD)', 'Preisdaten: TCGplayer über TCGCSV']) await expect(popover).toContainText(part);
    await expect(popover).toContainText('Zuletzt aktualisiert:');
    await expectAccessible(page);
    await page.keyboard.press('Escape');
    await expect(popover).toBeHidden();
    await expect(info(page)).toBeFocused();
    await expectAccessible(page);

    // Übersicht: je Währung ein Kopf, keine Summe über Währungen.
    await page.goto('/de');
    await expect(page.getByRole('heading', { name: 'Gesamtwert in Euro (EUR)' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Gesamtwert in US-Dollar (USD)' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Gesamtwert', exact: true })).toHaveCount(0);
    const eur = page.getByRole('region', { name: 'Gesamtwert in Euro (EUR)' });
    const usd = page.getByRole('region', { name: 'Gesamtwert in US-Dollar (USD)' });
    await expect(eur).not.toContainText('$');
    await expect(usd).not.toContainText('€');
    await expect(usd).toContainText(/12,00\s\$/);
    await expectAccessible(page);

    // Englisch: Zeichen nach der Sprache der Seite.
    await page.goto('/en/collection/cards');
    await expect(page.getByRole('row').filter({ hasText: 'Sample Card 1' }).getByRole('cell').nth(2).locator('[data-sensitive-value]')).toHaveText('$12.00');

    // Ein Konto nur mit EUR sieht keine USD-Werte, auch wenn TCGCSV an ist.
    await signOut(page);
    await signIn(page, 'zweit@example.test');
    for (const path of ['/de', '/de/bestand', '/de/bestand/karten']) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(page.locator('main'), path).not.toContainText('$');
      await expect(page.locator('main'), path).not.toContainText('USD');
      await expect(page.locator('main'), path).not.toContainText('TCGplayer');
    }
    await expect(footer(page)).toHaveText('Preise: Cardmarket');
    await page.goto('/de/hinzufuegen');
    await expect(page.getByLabel('Kaufpreis je Stück')).toBeVisible();
    await expect(page.getByLabel('Währung des Kaufpreises')).toHaveCount(0);
  } finally {
    await signOut(page);
    await switchTcgcsv(page, false);
  }
  expect(errors).toEqual([]);
});

// Das (i) öffnet am Handy beim Tippen (Spec Preise §7.7b); ein Konto nur mit EUR sieht nur Cardmarket.
test.describe('price footer on a phone', () => {
  test.use({ hasTouch: true, viewport: { width: 360, height: 740 } });
  test('the (i) opens on tap and names the origin of the prices on the page', async ({ page }) => {
    const errors = consoleErrors(page);
    await signIn(page, 'zweit@example.test');
    await page.goto('/de/bestand/karten');
    await expect(footer(page)).toHaveText('Preise: Cardmarket');
    await info(page).tap();
    const popover = page.getByRole('dialog', { name: 'Herkunft der Preise' });
    await expect(popover).toContainText('Preisdaten: Cardmarket');
    await expect(popover).not.toContainText('TCGplayer');
    await expectAccessible(page);
    expect(errors).toEqual([]);
  });
});
