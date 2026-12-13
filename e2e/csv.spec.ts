import { expect, test } from '@playwright/test';
import { csvFile, DRAGONSHIELD_HEADERS, DRAGONSHIELD_PREAMBLE, MANABOX_HEADERS } from '../tests/fixtures/foreign-csv';
import { consoleErrors, expectAccessible, signIn } from './helpers';

// CSV-Import (Spec CSV §5): Datei hochladen → Vorschau ändert nichts → Übernehmen → Zeile zuordnen. Zweimal hochladen bringt nichts Neues.
// Eigenes, leeres Konto; axe in beiden Themes, hell und dunkel.
const FILE = { name: 'bestand.csv', mimeType: 'text/csv', buffer: Buffer.from('Art;Spiel;Name;Menge;Kaufpreis;Status;Lieblingsfarbe\nsealed;demo-game;Synthetic Demo Box;2;25,00;;blau\nsealed;demo-game;Kaputte Zeile;x;;;\nsealed;demo-game;Alte Box;1;;sold;\n') };

test('a file goes through the preview into the list, and a row can be assigned', async ({ page }) => {
  const errors = consoleErrors(page);
  await signIn(page, 'csv@example.test');
  await page.goto('/de/bestand/zu-klaeren');
  await page.getByText('Datei importieren').click();
  await page.getByLabel('Datei wählen').setInputFiles(FILE);
  await page.getByRole('button', { name: 'Vorschau' }).click();
  await expect(page.getByText('1 neu', { exact: true })).toBeVisible();
  await expect(page.getByText('1 geöffnete oder verkaufte Zeile übersprungen')).toBeVisible();
  await expect(page.getByText(/Zeile 3, Menge:/)).toBeVisible();
  await expect(page.getByText('Ignorierte Spalten: Lieblingsfarbe')).toBeVisible();
  await expectAccessible(page);
  // Die Vorschau hat nichts geschrieben.
  await expect(page.getByRole('heading', { name: 'Offene Zeilen' })).toHaveCount(0);
  await page.getByRole('button', { name: '1 übernehmen' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'in die Liste übernommen' })).toContainText('1 Zeile');
  const row = page.getByRole('listitem').filter({ hasText: 'Synthetic Demo Box' });
  await expect(row).toContainText('Aus einer Datei');
  // Dieselbe Datei noch einmal: 0 neu, „Übernehmen“ gesperrt, die Wahl „Als neuer Vorgang“ erscheint.
  await page.getByLabel('Datei wählen').setInputFiles(FILE);
  await page.getByRole('button', { name: 'Vorschau' }).click();
  await expect(page.getByText('1 schon importiert')).toBeVisible();
  await expect(page.getByRole('button', { name: '0 übernehmen' })).toBeDisabled();
  await page.getByLabel('Als neuen Vorgang importieren').check();
  await expect(page.getByRole('button', { name: '1 übernehmen' })).toBeEnabled();
  await page.reload();
  // Zuordnen: die Zeile wird zum Posten.
  await row.getByRole('button', { name: 'Zuordnen' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Suchen' }).click();
  await dialog.getByRole('button', { name: /Synthetic Demo Box/ }).click();
  await expectAccessible(page);
  await dialog.getByRole('button', { name: 'Zuordnen', exact: true }).click();
  await expect(dialog).toBeHidden();
  await page.goto('/de/bestand/produkte');
  await expect(page.getByRole('row').filter({ hasText: 'Synthetic Demo Box' }).first()).toContainText('2');
  expect(errors).toEqual([]);
});

// Gegenlesen #81: Eine Zeile, die der Import im Katalog gefunden hat, kommt vorbelegt in den Dialog und lässt sich ohne Suche bestätigen.
test('a row found in the catalog is assigned without a search', async ({ page }) => {
  const errors = consoleErrors(page);
  await signIn(page, 'csv@example.test');
  await page.goto('/de/bestand/zu-klaeren');
  await page.getByText('Datei importieren').click();
  await page.getByLabel('Datei wählen').setInputFiles({ name: 'gefunden.csv', mimeType: 'text/csv', buffer: Buffer.from('Art;Spiel;Name;Set;Nummer;Menge;Sprache\ncard;demo-game;Nur der Dateiname;demo-set;TG29;2;en\n') });
  await page.getByRole('button', { name: 'Vorschau' }).click();
  await expect(page.getByText('1 im Katalog gefunden')).toBeVisible();
  await page.getByRole('button', { name: '1 übernehmen' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'in die Liste übernommen' })).toBeVisible();
  const row = page.getByRole('listitem').filter({ hasText: 'Nur der Dateiname' });
  await row.getByRole('button', { name: 'Zuordnen' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Ausgewählt: Überraschung')).toBeVisible();
  await expect(dialog.getByLabel('Menge')).toHaveValue('2');
  await expectAccessible(page);
  await dialog.getByRole('button', { name: 'Zuordnen', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(row).toHaveCount(0);
  await page.goto('/de/bestand/karten');
  await expect(page.getByRole('row').filter({ hasText: 'Überraschung' }).first()).toContainText('2');
  expect(errors).toEqual([]);
});

// Spec Fremd-Import §2–§4: Dateien aus anderen Apps werden an ihren Spalten erkannt. Testdateien erfunden, Köpfe aus dem Formatnachweis
// (`tests/fixtures/foreign-csv.ts`). In der E2E-Instanz ist nur das Demo-Spiel eingeschaltet: ManaBox gehört zu Magic, die Zeile ist dort ein Fehler.
test('a ManaBox export is recognized; without Magic switched on its row names the game', async ({ page }) => {
  const errors = consoleErrors(page);
  await signIn(page, 'csv@example.test');
  await page.goto('/de/bestand/zu-klaeren');
  await page.getByText('Datei importieren').click();
  const file = csvFile(MANABOX_HEADERS[20], [{ Name: 'Synthetic ManaBox Card', 'Set code': 'SYN', 'Collector number': '1', Foil: 'foil', Quantity: '1', Condition: 'near_mint', Language: 'en', Proxy: 'true', 'Purchase price': '1.50', 'Purchase price currency': 'EUR' }]);
  await page.getByLabel('Datei wählen').setInputFiles({ name: 'manabox.csv', mimeType: 'text/csv', buffer: Buffer.from(file) });
  await page.getByRole('button', { name: 'Vorschau' }).click();
  await expect(page.getByText('Erkannt: ManaBox-Export')).toBeVisible();
  await expect(page.getByText(/Zeile 2, Spiel:/)).toBeVisible();
  await expect(page.getByText(/Ignorierte Spalten: Binder Name, Binder Type/)).toBeVisible();
  await expect(page.getByRole('button', { name: '0 übernehmen' })).toBeDisabled();
  expect(errors).toEqual([]);
});

test('a Dragon Shield export needs the game, is matched over set and number, and an unknown print asks for the variant', async ({ page }) => {
  const errors = consoleErrors(page);
  await signIn(page, 'csv@example.test');
  await page.goto('/de/bestand/zu-klaeren');
  await page.getByText('Datei importieren').click();
  const file = csvFile(DRAGONSHIELD_HEADERS.cardmarket, [{ 'Folder Name': 'Synthetic', Quantity: '3', 'Card Name': 'Synthetic Dragon Card', 'Set Code': 'DEMO-SET', 'Card Number': 'tg29',
    Condition: 'NearMint', Printing: 'Rainbow Holo', Language: 'English', 'Price Bought': '2.50', 'Date Bought': '2026-05-15' }], DRAGONSHIELD_PREAMBLE, '\r\n');
  // Wie der Export des Herstellers: UTF-16LE ohne BOM.
  await page.getByLabel('Datei wählen').setInputFiles({ name: 'dragonshield.csv', mimeType: 'text/csv', buffer: Buffer.from(file, 'utf16le') });
  await page.getByRole('button', { name: 'Vorschau' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Diese Datei nennt das Spiel nicht' })).toBeVisible();
  await page.getByLabel('Spiel', { exact: true }).selectOption('demo-game');
  await page.getByRole('button', { name: 'Vorschau' }).click();
  await expect(page.getByText('Erkannt: Dragon-Shield-Export')).toBeVisible();
  await expect(page.getByText('1 im Katalog gefunden')).toBeVisible();
  await expect(page.getByText('1 Zeile mit Kaufpreis ohne Währung: Der Betrag steht in der Notiz.')).toBeVisible();
  await expect(page.getByText('1 Zeile mit unbekanntem Druck: Die Variante wählst du beim Zuordnen.')).toBeVisible();
  await expectAccessible(page);
  await page.getByRole('button', { name: '1 übernehmen' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'in die Liste übernommen' })).toBeVisible();
  const row = page.getByRole('listitem').filter({ hasText: 'Synthetic Dragon Card' });
  await expect(row).toContainText('Druck laut Datei: Rainbow Holo');
  await expect(row).toContainText('Kaufpreis laut Datei: 2.50, ohne Währung');
  // Der Dialog kommt mit dem gefundenen Objekt, aber ohne Variante: Zuordnen erst nach der Wahl.
  await row.getByRole('button', { name: 'Zuordnen' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Variante')).toHaveValue('');
  await expect(dialog.getByRole('button', { name: 'Zuordnen', exact: true })).toBeDisabled();
  await expectAccessible(page);
  await dialog.getByLabel('Variante').selectOption({ label: 'Normal' });
  await dialog.getByRole('button', { name: 'Zuordnen', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(row).toHaveCount(0);
  // Die erste Vorschau ohne Spiel antwortet absichtlich mit 400 (`CSV_GAME_REQUIRED`).
  expect(errors.filter(e => !/^Failed to load resource: the server responded with a status of 400\b/.test(e))).toEqual([]);
});
