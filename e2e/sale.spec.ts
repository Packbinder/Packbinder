import { expect, test } from '@playwright/test';
import { consoleErrors, expectAccessible, password, signIn } from './helpers';

// Verkaufen mit Gewinn (Spec Verkaufen §4): einen Teil verkaufen → Archiv „verkauft“ zeigt Erlös und Gewinn → Übersicht zeigt die
// Kachel → „Doch nicht verkauft“ führt den Posten wieder zusammen. Eigenes, leeres Konto; axe in beiden Themes, hell und dunkel.
test('sell part of an entry, see the profit in the archive and the overview tile, then take the sale back', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 360, height: 740 });
  await signIn(page, 'verkaufen@example.test');
  // Drei Boxen zu je 25 €.
  await page.goto('/de/hinzufuegen/produkt');
  await page.getByLabel('Name oder Set').fill('Synthetic Demo');
  await page.getByLabel('Name oder Set').press('Enter');
  await page.getByRole('button', { name: /Synthetic Demo Box/ }).click();
  await page.getByLabel('Kaufpreis je Stück').fill('25');
  await page.getByRole('textbox', { name: 'Menge' }).fill('3');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'gespeichert' })).toContainText('Synthetic Demo Box gespeichert, 3 ×.');
  // Am Handy: zwei Stück für je 40 € mit 5 € Gebühren über Cardmarket verkaufen.
  await page.goto('/de/bestand/produkte');
  await page.getByRole('button', { name: 'Synthetic Demo Box verkaufen' }).click();
  const dialog = page.getByRole('dialog', { name: 'Synthetic Demo Box verkaufen' });
  await dialog.getByLabel('Wie viele verkaufst du? (1 bis 3)').fill('2');
  await dialog.getByLabel('Verkaufspreis je Stück').fill('40');
  await dialog.getByLabel('Gebühren').fill('5');
  await dialog.getByLabel('Plattform').fill('Cardmarket');
  await expectAccessible(page);
  await dialog.getByRole('button', { name: 'Verkaufen', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('listitem').filter({ hasText: 'Synthetic Demo Box' })).toContainText('1 ×');
  // Archiv „verkauft“ am Desktop: Datum, Plattform, Erlös 2 × 40 − 5 = 75 €, Gewinn 75 − 50 = +25 €.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByLabel('Ansicht').selectOption({ label: 'Archiv: verkauft' });
  await page.getByRole('button', { name: 'Anzeigen' }).click();
  await expect(page).toHaveURL(/archiv=verkauft/);
  const sold = page.getByRole('row').filter({ hasText: 'Synthetic Demo Box' }).filter({ hasText: 'verkauft am' });
  await expect(sold).toHaveCount(1);
  await expect(sold).toContainText(/verkauft am \d{2}\.\d{2}\.\d{4} über Cardmarket/);
  await expect(sold).toContainText('Erlös 75,00 €');
  await expect(sold).toContainText('Gewinn +25,00 €');
  await expectAccessible(page);
  // Übersicht: Kachel „Verkäufe“ mit Gewinn gesamt und im Jahr.
  await page.goto('/de');
  const tile = page.getByRole('region', { name: 'Verkäufe' });
  await expect(tile).toContainText('1 Verkauf');
  await expect(tile).toContainText('Gewinn gesamt+25,00 €');
  await expect(tile).toContainText('Erlös75,00 €');
  await expectAccessible(page);
  // Zurücknehmen: der Posten ist wieder ganz im Bestand, die Kachel verschwindet.
  await tile.getByRole('link', { name: 'Verkaufte Produkte im Archiv' }).click();
  await page.getByRole('button', { name: 'Synthetic Demo Box: doch nicht verkauft' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Doch nicht verkauft' }).click();
  await expect(page.getByRole('row').filter({ hasText: 'Synthetic Demo Box' })).toHaveCount(0);
  await page.goto('/de/bestand/produkte');
  await expect(page.getByRole('row').filter({ hasText: 'Synthetic Demo Box' }).first()).toContainText('3');
  await page.goto('/de');
  await expect(page.getByRole('heading', { name: 'Verkäufe' })).toHaveCount(0);
  expect(errors).toEqual([]);
});

// Codeprüfung 02.11.2026 (medium): Läuft die Sitzung beim Verkaufen ab, öffnet der Dialog nach der Anmeldung mit dem Entwurf wieder.
// Eigenes Produkt mit eindeutigem Namen: der Test oben lässt im selben Konto eine „Synthetic Demo Box“ zurück.
test('an expired session while selling brings the dialog back with the draft', async ({ page, context }) => {
  const name = 'Entwurfskiste';
  await page.setViewportSize({ width: 360, height: 740 });
  await signIn(page, 'verkaufen@example.test');
  await page.goto('/de/hinzufuegen/produkt');
  await page.getByLabel('Name oder Set').fill(name);
  await page.getByLabel('Name oder Set').press('Enter');
  await page.getByRole('button', { name: 'Produkt anlegen' }).click();
  await expect(page.getByText(`Ausgewählt: ${name}`)).toBeVisible();
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'gespeichert' })).toBeVisible();
  await page.goto('/de/bestand/produkte');
  await page.getByRole('button', { name: `${name} verkaufen` }).click();
  const dialog = page.getByRole('dialog', { name: `${name} verkaufen` });
  await dialog.getByLabel('Verkaufspreis je Stück').fill('40');
  await dialog.getByLabel('Plattform').fill('Cardmarket');
  await context.clearCookies();
  await dialog.getByRole('button', { name: 'Verkaufen', exact: true }).click();
  await expect(page).toHaveURL(/\/de\/anmelden\?next=%2Fde%2Fbestand%2Fprodukte&expired=1$/);
  await page.getByLabel('E-Mail').fill('verkaufen@example.test');
  await page.getByLabel('Passwort', { exact: true }).fill(password());
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await expect(page).toHaveURL(/\/de\/bestand\/produkte$/);
  const again = page.getByRole('dialog', { name: `${name} verkaufen` });
  await expect(again.getByLabel('Verkaufspreis je Stück')).toHaveValue('40');
  await expect(again.getByLabel('Plattform')).toHaveValue('Cardmarket');
  await again.getByRole('button', { name: 'Abbrechen' }).click();
  await page.getByRole('button', { name: `${name} löschen` }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Löschen' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: name })).toHaveCount(0);
});
