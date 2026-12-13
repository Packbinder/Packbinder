import { expect, test, type Page } from '@playwright/test';
import { consoleErrors, expectAccessible, signIn } from './helpers';

// T2.5 Preisverlauf je Objekt (Oberfläche): Aufklapper „Verlauf“ am Bestandsposten und an der Katalogzeile. Läuft vor
// collection.spec.ts (alphabetisch), das die Posten löscht; die Testdaten geben den Posten vor dem ältesten Abruf an.

// Kalendertage in Europe/Berlin (#25): heute dort, dann n Tage zurück. n × 24 h verrutscht zwischen 23 und 24 Uhr in den Tagen nach einer
// Zeitumstellung um einen Tag.
const daysAgo = (n: number, now = new Date()) => {
  const day = new Date(`${new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(now)}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - n);
  return new Intl.DateTimeFormat('de-DE', { timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric' }).format(day);
};

test('daysAgo counts calendar days in Berlin across a clock change', () => {
  // 05.11.2026, 23:30 Uhr in Berlin (MEZ); 20 Tage davor ist der 16.10. (MESZ), nicht der 17.10. wie mit 20 × 24 h.
  expect(daysAgo(20, new Date('2026-11-05T22:30:00Z'))).toBe('16.10.2026');
  expect(daysAgo(0, new Date('2026-11-05T22:30:00Z'))).toBe('05.11.2026');
  expect(daysAgo(1, new Date('2026-03-29T21:30:00Z'))).toBe('28.03.2026');
});

async function openHistory(page: Page, name: string) {
  const tile = page.locator('li').filter({ has: page.getByRole('heading', { name, exact: true }) }).first();
  await tile.getByText('Verlauf', { exact: true }).click();
  const section = tile.locator('section');
  await expect(section).toBeVisible();
  return section;
}

test('price history on the collection entry: step line, table, no axe violations, at 360 and 1280 px', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 360, height: 740 });
  await signIn(page);
  await page.goto('/de/bestand/karten');
  const section = await openHistory(page, 'Überraschung');
  // Stufenlinie mit Lücken (Tage ohne Abruf) und Zusammenfassung.
  const svg = section.locator('svg[role="img"]');
  await expect(svg).toBeVisible();
  expect((await svg.getAttribute('aria-label'))!).toMatch(/Preisverlauf von Überraschung: \d+ Werte von .+ bis .+, Lücken bleiben offen\./);
  // Tabelle umschalten: Tag, Wert, Marke. Abruf-Lücken und Tage „Quelle aus“ haben keine Zeile (kein ok-Import, Spec §4.4
  // Schritt 3); 26 ok-Läuftage mit je geändertem Wert = 26 Zeilen plus Kopfzeile, und nie 0,00 € (fehlender Preis ist kein Preis).
  await section.getByText('Tabelle', { exact: true }).click();
  const table = section.getByRole('region', { name: 'Tabelle' });
  await expect(table.getByRole('row').filter({ hasText: 'kein Wert' })).toHaveCount(0);
  await expect(table.getByRole('row')).toHaveCount(27);
  await expect(table).not.toContainText('0,00 €');
  // Die E2E-Preise liegen relativ zu heute (Server-Zeitzone Europe/Berlin): Tage −20 und −7 haben einen Abruf, −19, −9 und −8 nicht.
  for (const n of [20, 7]) await expect(table).toContainText(daysAgo(n));
  for (const n of [19, 9, 8]) await expect(table).not.toContainText(daysAgo(n));
  await expect(table).not.toContainText('Lücke');
  await expectAccessible(page);
  // Desktop: dieselbe Zeile in der Tabelle des Bestands.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/de/bestand/karten');
  // Der Verlauf hat eine eigene Tabellenzeile; den Posten nennt sie für Screenreader.
  const row = page.getByRole('row').filter({ has: page.getByText('Verlauf', { exact: true }) }).filter({ hasText: 'Überraschung' }).first();
  await row.getByText('Verlauf', { exact: true }).click();
  await expect(row.locator('svg[role="img"]')).toBeVisible();
  await expectAccessible(page);
  expect(errors).toEqual([]);
});

test('price history in the catalog set view: the row of an owned card offers the history', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 360, height: 740 });
  await signIn(page);
  await page.goto('/de/katalog/demo-game');
  const sets = page.getByRole('list', { name: 'Sets von Demo' }).getByRole('listitem');
  // Die Katalogzeile der eigenen Karte bietet den Verlauf. Der besessene Posten gehört zur Paketkarte „Überraschung“
  // (Paket „Demo Set“, Seed-Export); die 60 Probekarten des E2E-Katalog-Sets besitzt niemand.
  const demoSet = sets.filter({ hasText: 'Demo Set' }).first();
  await expect(demoSet).toBeVisible();
  await demoSet.getByRole('link').click();
  const owned = page.locator('li').filter({ has: page.getByRole('heading', { name: 'Überraschung', exact: true }) }).first();
  await expect(owned.getByText('Verlauf', { exact: true })).toBeVisible();
  await owned.getByText('Verlauf', { exact: true }).click();
  await expect(owned.locator('svg[role="img"]')).toBeVisible();
  await expectAccessible(page);
  // Englisch: dasselbe Set, ohne Besitz an einer Probekarte kein Aufklapper.
  await page.goto('/en/catalog/demo-game');
  const setsEn = page.getByRole('list', { name: 'Sets of Demo' }).getByRole('listitem');
  await setsEn.filter({ hasText: 'Demo Set' }).first().getByRole('link').click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Demo Set');
  const unowned = page.locator('li').filter({ has: page.getByRole('heading', { name: 'Demo Card', exact: true }) }).first();
  await expect(unowned).toBeVisible();
  expect(errors).toEqual([]);
});
