import { expect, test, type Page } from '@playwright/test';
import { consoleErrors, expectAccessible, signIn } from './helpers';

// Öffnen mit Einstand (Spec Öffnen §5, Plan O3): Am Sealed-Posten öffnen, Inhalt erfassen, Einstand verteilt sichtbar;
// abbrechen und später ergänzen; Archiv; Zurücksetzen. Daten hängen aufeinander, der letzte Test räumt auf.

/** Den Inhalt im Dialog erfassen: suchen, Treffer wählen, übernehmen. */
async function addContent(page: Page, name: string) {
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name oder Set').fill(name);
  await dialog.getByLabel('Name oder Set').press('Enter');
  await dialog.getByRole('button', { name: new RegExp(name) }).first().click();
  await dialog.getByRole('button', { name: 'Übernehmen' }).click();
}

async function collection(page: Page) {
  await page.goto('/de/bestand/produkte');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
}

/**
 * Der eigene Posten „Synthetic Demo Box“: am Handy eine Kachel, am Desktop eine Tabellenzeile. Der Filter auf
 * „eigenes Produkt“ trennt ihn von Katalog-Posten gleichen Namens; am Desktop trägt auch die Katalog-Zeile ihn nicht.
 */
function ownBox(page: Page) {
  return page.locator('li, tr').filter({ hasText: 'Synthetic Demo Box' }).filter({ has: page.getByRole('button', { name: 'Produkt öffnen' }) })
    .filter({ hasNotText: 'Synthetische Box' }).first();
}

test('display opens with two boosters, the purchase price spreads, the archive shows the opening', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 360, height: 740 });
  await signIn(page);
  // Produkt hinzufügen, 25 €, zweimal, damit die Stückzahl-Abfrage kommt.
  await page.goto('/de/hinzufuegen/produkt');
  await page.getByLabel('Name oder Set').fill('Synthetic Demo');
  await page.getByLabel('Name oder Set').press('Enter');
  await page.getByRole('button', { name: /Synthetic Demo Box/ }).click();
  await page.getByLabel('Kaufpreis je Stück').fill('25');
  await page.getByRole('textbox', { name: 'Menge' }).fill('2');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'gespeichert' })).toContainText('Synthetic Demo Box gespeichert, 2 ×.');
  await collection(page);
  // Am Posten öffnen, beide Stück, heute, zwei Booster als Inhalt.
  await ownBox(page).getByRole('button', { name: 'Produkt öffnen' }).click();
  const dialog = page.getByRole('dialog');
  const count = dialog.getByLabel('Wie viele öffnest du? (1 bis 2)');
  await count.fill('2');
  await addContent(page, 'Synthetic Demo Box');
  await dialog.getByLabel('Menge', { exact: true }).fill('2');
  await dialog.getByRole('button', { name: 'Vorschau' }).click();
  await expect(dialog.getByRole('status')).toContainText('Einstand gesamt');
  await dialog.getByRole('button', { name: 'Öffnen', exact: true }).click();
  await expect(dialog).toBeHidden();
  // Am geöffneten Posten (Archiv): Inhaltsliste mit Summe; der Öffnungsposten trägt „aus Öffnung“ nicht, sondern die Herkunft steht am Inhalt.
  await page.goto('/de/bestand/produkte?archiv=1');
  const opened = page.getByRole('listitem').filter({ hasText: 'Inhalt der Öffnung' });
  await expect(opened).toContainText('Synthetic Demo Box');
  await expect(opened).toContainText('2 ×');
  // Der Inhalts-Posten ist aktiv und trägt die Herkunft „aus Öffnung: …“.
  await page.goto('/de/bestand/produkte');
  await expect(page.getByText('aus Öffnung: Synthetic Demo Box').first()).toBeVisible();
  // Archiv ist erreichbar, die Übersicht zählt die Öffnung.
  await expectAccessible(page);
  await page.goto('/de/bestand');
  await expect(page.getByText('Posten geöffnet oder verkauft')).toBeVisible();
  expect(errors).toEqual([]);
});

test('cancel the dialog, add contents later, reset the opening', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page);
  await page.goto('/de/hinzufuegen/produkt');
  await page.getByLabel('Name oder Set').fill('Synthetic Demo');
  await page.getByLabel('Name oder Set').press('Enter');
  await page.getByRole('button', { name: /Synthetic Demo Box/ }).click();
  await page.getByRole('button', { name: 'Speichern' }).click();
  // Andere Tests hinterlassen schon Boxen: der Menge-Dialog kann kommen, der Posten entsteht so oder so.
  const saved = page.getByRole('status').filter({ hasText: 'gespeichert' });
  const merge = page.getByRole('dialog', { name: 'Menge erhöhen?' });
  await merge.or(saved).first().waitFor();
  if (await merge.isVisible()) await merge.getByRole('button', { name: 'Menge erhöhen' }).click();
  await expect(saved).toContainText('Synthetic Demo Box gespeichert');
  await collection(page);
  await ownBox(page).getByRole('button', { name: 'Produkt öffnen' }).click();
  const dialog = page.getByRole('dialog');
  // Abbrechen: nichts passiert, der Posten bleibt aktiv.
  await dialog.getByRole('button', { name: 'Schließen' }).click();
  await expect(dialog).toBeHidden();
  await expect(ownBox(page).getByRole('button', { name: 'Produkt öffnen' })).toBeVisible();
  // Später weiter erfassen: ohne Inhalt öffnen, dann im Archiv Inhalt ergänzen.
  await ownBox(page).getByRole('button', { name: 'Produkt öffnen' }).click();
  await dialog.getByRole('button', { name: 'Später weiter erfassen' }).click();
  await expect(dialog).toBeHidden();
  await page.goto('/de/bestand/produkte?archiv=1');
  const opened = page.getByRole('row').filter({ hasText: 'Noch kein Inhalt erfasst.' });
  await expect(opened).toContainText('Synthetic Demo Box');
  await expect(opened).toContainText('Noch kein Inhalt erfasst.');
  await opened.getByRole('button', { name: 'Inhalt ergänzen' }).click();
  await addContent(page, 'Synthetic Demo Box');
  await dialog.getByRole('button', { name: 'Inhalt speichern' }).click();
  await expect(dialog).toBeHidden();
  // Die Öffnung dieses Tests zeigt 1 Posten (die von Test 1 zeigt 2); der Einstand bleibt ohne Kaufpreis leer.
  const filled = page.getByRole('row').filter({ hasText: 'Inhalt der Öffnung' }).filter({ hasText: '1 Posten' });
  await expect(filled).toContainText('1 ×');
  // Zurücksetzen mit Rückfrage: Inhalt behalten (nur lösen), der Posten ist wieder aktiv.
  await filled.getByRole('button', { name: 'Zurücksetzen' }).click();
  await expect(page.getByRole('heading', { name: 'Öffnung zurücksetzen?' })).toBeVisible();
  await page.getByRole('button', { name: 'Inhalt behalten (nur lösen)' }).click();
  await expect(page).toHaveURL(/\/de\/bestand\/produkte\?archiv=1$/);
  await expect(filled).toHaveCount(0);
  await page.goto('/de/bestand/produkte');
  await expect(ownBox(page).getByRole('button', { name: 'Produkt öffnen' })).toBeVisible();
  expect(errors).toEqual([]);
});

// Nachbesserung PR #59 (high 3, high 4, medium 7, 10, 11): Display → Booster → Karten mit Variante und Zustand im eigenen, leeren Konto.
// Ohne aktive Posten bleibt das Archiv erreichbar; die Vorschau zeigt die Verteilung je Zeile; die Herkunft springt zur Öffnung.
test('display, boosters, then cards with variant and condition; archive without active entries; origin links to the opening', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page, 'oeffnen@example.test');
  await page.goto('/de/hinzufuegen/produkt');
  await page.getByLabel('Name oder Set').fill('Synthetic Demo');
  await page.getByLabel('Name oder Set').press('Enter');
  await page.getByRole('button', { name: /Synthetic Demo Box/ }).click();
  await page.getByLabel('Kaufpreis je Stück').fill('30');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'gespeichert' })).toBeVisible();
  // Später weiter erfassen: danach gibt es keinen aktiven Posten mehr, die Übersicht führt trotzdem ins Archiv.
  await collection(page);
  await page.getByRole('button', { name: 'Produkt öffnen' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Später weiter erfassen' }).click();
  await expect(dialog).toBeHidden();
  await page.goto('/de/bestand');
  await page.getByRole('link', { name: '1 Posten geöffnet oder verkauft' }).click();
  const display = page.getByRole('row').filter({ hasText: 'Noch kein Inhalt erfasst.' });
  await display.getByRole('button', { name: 'Inhalt ergänzen' }).click();
  await addContent(page, 'Synthetic Demo Box');
  await dialog.getByLabel('Menge', { exact: true }).fill('2');
  await dialog.getByRole('button', { name: 'Vorschau' }).click();
  await expect(dialog.getByRole('list', { name: 'Verteilung je Zeile' })).toContainText('2 × 15,00 €');
  await dialog.getByRole('button', { name: 'Inhalt speichern' }).click();
  await expect(dialog).toBeHidden();
  // Einen Booster öffnen: eine Karte als Reverse Holo in Excellent.
  await collection(page);
  await page.getByRole('row').filter({ hasText: 'aus Öffnung' }).getByRole('button', { name: 'Produkt öffnen' }).click();
  await dialog.getByLabel('Name oder Set').fill('Probekarte 7');
  await dialog.getByLabel('Name oder Set').press('Enter');
  await dialog.getByRole('button', { name: /Probekarte 7/ }).click();
  await dialog.getByLabel('Variante').selectOption({ label: 'Reverse Holo' });
  await dialog.getByLabel('Zustand').selectOption({ label: 'Excellent' });
  await dialog.getByRole('button', { name: 'Übernehmen' }).click();
  await expect(dialog.getByRole('listitem').filter({ hasText: 'Probekarte 7' })).toContainText(/Reverse Holo, (EN|DE), Excellent/);
  await dialog.getByRole('button', { name: 'Vorschau' }).click();
  await expect(dialog.getByRole('list', { name: 'Verteilung je Zeile' })).toContainText('Probekarte 7');
  await expect(dialog.getByRole('list', { name: 'Verteilung je Zeile' })).toContainText('1 × 15,00 €');
  await dialog.getByRole('button', { name: 'Öffnen', exact: true }).click();
  await expect(dialog).toBeHidden();
  await page.goto('/de/bestand/karten');
  const card = page.getByRole('row').filter({ hasText: 'Probekarte 7' }).first();
  await expect(card).toContainText(/Reverse Holo, (EN|DE), Excellent/);
  await card.getByRole('link', { name: /aus Öffnung: Synthetic Demo Box/ }).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/archiv=1&posten=/);
  await expect(page.getByRole('row').filter({ hasText: 'Inhalt der Öffnung' })).toHaveCount(1);
  await expect(page.getByRole('row').filter({ hasText: 'Inhalt der Öffnung' })).toContainText('Probekarte 7');
  await expectAccessible(page);
  expect(errors).toEqual([]);
});

// TCG-30: echtes Magic-Modul im synthetischen E2E-Katalog; danach wieder ausschalten.
test('Magic display opens with nonfoil DE, foil EN and etched DE cards', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page);
  const toggle = async (on: boolean) => {
    await page.goto('/de/einstellungen/verwaltung');
    const sw = page.getByRole('switch', { name: 'Magic: The Gathering einschalten' });
    if ((await sw.getAttribute('aria-checked')) !== String(on)) await sw.click();
    await expect(sw).toHaveAttribute('aria-checked', String(on));
  };
  await toggle(true);
  try {
    await page.goto('/de/hinzufuegen/produkt');
    await page.getByLabel('Name oder Set').fill('Synthetic Magic Display');
    await page.getByLabel('Name oder Set').press('Enter');
    await page.getByRole('button', { name: /Synthetic Magic Display/ }).click();
    await page.getByLabel('Kaufpreis je Stück').fill('10,01');
    await page.getByRole('button', { name: 'Speichern' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'gespeichert' })).toBeVisible();
    await collection(page);
    await page.getByRole('row').filter({ hasText: 'Synthetic Magic Display' }).getByRole('button', { name: 'Produkt öffnen' }).click();
    const dialog = page.getByRole('dialog');
    for (const [variant, language] of [['nonfoil', 'de'], ['foil', 'en'], ['etched', 'de']]) {
      await dialog.getByLabel('Name oder Set').fill('Synthetic Magic Card');
      await dialog.getByLabel('Name oder Set').press('Enter');
      await dialog.getByRole('list', { name: /Treffer/ }).getByRole('button', { name: /Synthetic Magic Card/ }).click();
      await dialog.getByLabel('Variante').selectOption(variant);
      await dialog.getByLabel('Sprache', { exact: true }).selectOption(language);
      await dialog.getByRole('button', { name: 'Übernehmen' }).click();
      await expect(dialog.getByRole('listitem').filter({ hasText: `${variant}, ${language.toUpperCase()}` })).toContainText('Synthetic Magic Card');
    }
    await dialog.getByRole('button', { name: 'Vorschau' }).click();
    await expect(dialog.getByRole('list', { name: 'Verteilung je Zeile' })).toContainText('3,33 €');
    await expect(dialog.getByRole('list', { name: 'Verteilung je Zeile' })).toContainText('3,34 €');
    await dialog.getByRole('button', { name: 'Öffnen', exact: true }).click();
    await expect(dialog).toBeHidden();
    await page.goto('/de/bestand/karten');
    const cards = page.getByRole('row').filter({ hasText: 'Synthetic Magic Card' });
    await expect(cards).toHaveCount(3);
    for (const traits of ['nonfoil, DE', 'foil, EN', 'etched, DE']) await expect(cards.filter({ hasText: traits })).toHaveCount(1);
    await page.goto('/de/bestand/produkte?archiv=1');
    const opened = page.getByRole('row').filter({ hasText: 'Synthetic Magic Display' });
    await expect(opened).toContainText('Inhalt der Öffnung');
    await expect(opened).toContainText('10,01 €');
    await expectAccessible(page);
    expect(errors).toEqual([]);
  } finally { await toggle(false); }
});
