import { expect, test, type Page } from '@playwright/test';
import { ADMIN_EMAIL, consoleErrors, expectAccessible, password, pickSet, setChoices, setPicker, signIn } from './helpers';

// M5b1 (Plan M5, B2) mit den E2E-Testdaten aus A4: Das Setup spielt den synthetischen Export über POST /api/restore
// ins erste Konto ein (first-run.setup.ts). Die Abläufe hängen aufeinander auf: am Ende sind alle Posten gelöscht, die
// Historie bleibt.

/** Die Übersicht mit den eingespielten Daten. */
async function seeded(page: Page) {
  await page.goto('/de');
  await expect(page.getByRole('heading', { name: 'Gesamtwert' })).toBeVisible();
}

// Zwei Tests statt einem: Jede Seite läuft axe viermal (zwei Themes, hell und dunkel); alle sechs Seiten in einem Ablauf
// überschritten auf dem CI-Runner die 30 Sekunden je Test (Lauf 39863785971). Geprüft wird dasselbe.
test('seeded collection: overview and cards at 360 px, sources in the footer only, accessible', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 360, height: 740 });
  await signIn(page);
  await seeded(page);
  const games = page.getByRole('region', { name: 'Spiele' });
  await expect(games).toContainText('Marktwert');
  await expect(games).toContainText('Kaufpreis-Ersatz');
  // Spec Preise §7.7b: keine Quellennamen an Summen, eine kleine Zeile ganz unten.
  await expect(games).not.toContainText('Cardmarket');
  await expect(page.getByText('Preise: Cardmarket', { exact: true })).toBeVisible();
  await expectAccessible(page);
  await page.goto('/de/bestand/karten');
  await expect(page.getByText('geschenkt').filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText('kein Wert').filter({ visible: true }).first()).toBeVisible();
  await expectAccessible(page);
  expect(errors).toEqual([]);
});

test('seeded collection: collection top, sealed list and game view at 360 px, accessible', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 360, height: 740 });
  await signIn(page);
  for (const path of ['/de/bestand', '/de/bestand/produkte', '/de/bestand/demo-game', '/de/bestand/demo-game/karten']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expectAccessible(page);
  }
  expect(errors).toEqual([]);
});

// Review Focus 5: Lücken bleiben unverbunden; an einem Tag „Quelle aus“ nennt der Tooltip den Kaufpreis-Ersatz.
test('graph: gaps stay gaps, a source-off day shows the purchase fallback in the tooltip and the table', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page);
  await page.goto('/de/bestand');
  await page.getByRole('button', { name: '30 Tage' }).click();
  const value = page.locator('path.recharts-curve[stroke="var(--color-value)"]');
  expect((await value.getAttribute('d'))!.match(/M/g)!.length).toBeGreaterThanOrEqual(2);
  const surface = page.locator('[data-slot="chart"] .recharts-surface');
  const box = (await surface.boundingBox())!;
  const tooltip = page.locator('.recharts-tooltip-wrapper');
  let found = false;
  for (let x = box.x + 70; x < box.x + box.width && !found; x += 6) {
    await page.mouse.move(x, box.y + box.height / 2);
    found = (await tooltip.textContent())?.includes('Quelle aus') ?? false;
  }
  expect(found).toBe(true);
  await expect(tooltip).toContainText('Kaufpreis-Ersatz25,00');
  await page.getByText('Werte als Tabelle').click();
  const table = page.getByRole('region', { name: 'Werte als Tabelle' });
  await expect(table.getByRole('row').filter({ hasText: 'Lücken: Tage ohne Stand' })).toHaveCount(2);
  await expect(table.getByRole('row').filter({ hasText: 'Quelle aus' })).toHaveCount(2);
  await expect(table).not.toContainText('Cardmarket');
  await expect(page.getByText('Preise: Cardmarket', { exact: true })).toBeVisible();
});

// Spec §12 Punkt 8: Euro (Cardmarket) unter „Währungen“ aus → auf keiner Seite des Bestands ein Cardmarket-Wert, kein Marktanteil und
// nie „Marktwert 0,00 €“; wieder ein → Marktwert und Quellenangabe in der Fußzeile sind zurück.
const SOURCE_PAGES = ['/de', '/de/bestand', '/de/bestand/karten', '/de/bestand/produkte', '/de/bestand/demo-game', '/en', '/en/collection', '/en/collection/cards', '/en/collection/sealed', '/en/collection/demo-game'];
async function switchCardmarket(page: Page, on: boolean) {
  await page.goto('/de/einstellungen/verwaltung');
  const toggle = page.getByRole('switch', { name: 'Euro (EUR)' });
  await expect(toggle).toHaveAttribute('aria-checked', String(!on));
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', String(on));
}
test('source switch off: no Cardmarket value and no market share on overview, collection, cards, sealed and game view', async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page);
  await switchCardmarket(page, false);
  try {
    for (const path of SOURCE_PAGES) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      const main = page.locator('main');
      await expect(main, path).not.toContainText('Cardmarket');
      await expect(main.getByRole('listitem').filter({ hasText: /Marktwert|Market prices/ }), path).toHaveCount(0);
      await expect(main, path).not.toContainText(/(Marktwert|Market prices)\s*[-−]?€?\s?\d/);
      await expect(main.getByText(/^(Markt|Market)$/), path).toHaveCount(0);
      // Schlussleser Punkt 4: Ohne Cardmarket ist der Verlauf flach (Kaufpreis-Summe); die Y-Achse hat trotzdem keine Dubletten.
      if (await main.locator('[data-slot="chart"]').count()) {
        const ticks = main.locator('.recharts-yAxis-tick-labels .recharts-cartesian-axis-tick-value');
        await expect(ticks.nth(1), path).toBeVisible();
        const labels = await ticks.allTextContents();
        expect(new Set(labels).size, `${path}: ${labels.join(' | ')}`).toBe(labels.length);
      }
    }
  } finally {
    await switchCardmarket(page, true);
  }
  await page.goto('/de');
  const games = page.getByRole('region', { name: 'Spiele' });
  await expect(games.getByRole('listitem').filter({ hasText: 'Marktwert' }).first()).toBeVisible();
  await expect(page.getByText('Preise: Cardmarket', { exact: true })).toBeVisible();
});

test('filter with the keyboard only; browser back restores the previous choice', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page);
  await page.goto('/de/bestand/karten');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Karten');
  const filter = page.getByRole('form', { name: 'Filter' });
  // Gleiche Adresse, nur die Sortierung: Zurück setzt die Auswahl auf den Stand der Adresse.
  await filter.getByRole('combobox', { name: 'Sortierung' }).selectOption('name');
  await filter.getByRole('button', { name: 'Anzeigen' }).click();
  await expect(page).toHaveURL(/\/de\/bestand\/karten\?sort=name$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/de\/bestand\/karten$/);
  await expect(filter.getByRole('combobox', { name: 'Sortierung' })).toHaveValue('value');
  await page.goForward();
  await expect(filter.getByRole('combobox', { name: 'Sortierung' })).toHaveValue('name');
  await page.goto('/de/bestand/karten');
  await filter.getByRole('combobox', { name: 'Spiel' }).focus();
  // Pfeiltasten ändern nur die Auswahl; erst der Knopf wendet an.
  await page.keyboard.press('ArrowDown');
  await expect(page).toHaveURL(/\/de\/bestand\/karten$/);
  await page.keyboard.press('Tab');
  await expect(filter.getByRole('combobox', { name: 'Ordner' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Tab');
  // Set-Filter (Spec Karten §1): bleibt auf „Alle Sets“.
  await expect(setPicker(filter)).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(filter.getByRole('combobox', { name: 'Sortierung' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Tab');
  await expect(filter.getByRole('combobox', { name: 'Ansicht' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(filter.getByRole('button', { name: 'Anzeigen' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/de\/bestand\/demo-game\/karten\?folder=none&sort=difference$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Karten: Demo');
  await expect(filter.getByRole('combobox', { name: 'Sortierung' })).toHaveValue('difference');
  await expectAccessible(page);
  // Browser-Zurück: Adresse und Auswahl gehen gemeinsam zurück.
  await page.goBack();
  await expect(page).toHaveURL(/\/de\/bestand\/karten$/);
  await expect(filter.getByRole('combobox', { name: 'Spiel' })).toHaveValue('');
  await expect(filter.getByRole('combobox', { name: 'Ordner' })).toHaveValue('');
  await expect(filter.getByRole('combobox', { name: 'Sortierung' })).toHaveValue('value');
  await page.goForward();
  await expect(filter.getByRole('combobox', { name: 'Sortierung' })).toHaveValue('difference');
  // Die englische Adresse derselben Ansicht hält Spiel und Filter.
  await page.goto('/en/collection/demo-game/cards?folder=none&sort=difference');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Cards: Demo');
});

test('folders: create, refuse a duplicate, rename with the keyboard, delete after asking', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await signIn(page);
  await page.goto('/de/bestand');
  const folders = page.getByRole('region', { name: 'Ordner' });
  await expect(folders.getByRole('listitem').filter({ hasText: 'Synthetischer Ordner' })).toContainText('1 Posten');
  await folders.getByLabel('Neuer Ordner').fill('Keller');
  await folders.getByRole('button', { name: 'Anlegen' }).click();
  await expect(folders.getByRole('listitem').filter({ hasText: 'Keller' })).toContainText('0 Posten');
  await expect(folders.getByLabel('Neuer Ordner')).toHaveValue('');
  // Gleicher Name, andere Schreibung: Meldung am Feld, Fokus dort.
  await folders.getByLabel('Neuer Ordner').fill('keller');
  await folders.getByLabel('Neuer Ordner').press('Enter');
  await expect(folders.getByRole('alert')).toHaveText('Einen Ordner mit diesem Namen gibt es schon.');
  await expect(folders.getByLabel('Neuer Ordner')).toBeFocused();
  await expectAccessible(page);
  // Umbenennen nur mit Tastatur; Esc bricht ab, Enter speichert.
  await folders.getByRole('button', { name: 'Ordner Keller umbenennen' }).focus();
  await page.keyboard.press('Enter');
  const name = folders.getByLabel('Neuer Name für Keller');
  await expect(name).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(name).toBeHidden();
  await folders.getByRole('button', { name: 'Ordner Keller umbenennen' }).press('Enter');
  await folders.getByLabel('Neuer Name für Keller').fill('Keller-Regal');
  await page.keyboard.press('Enter');
  await expect(folders.getByRole('listitem').filter({ hasText: 'Keller-Regal' })).toBeVisible();
  // Löschen fragt nach; die Posten bleiben (Text im Dialog).
  await folders.getByRole('button', { name: 'Ordner Keller-Regal löschen' }).click();
  const dialog = page.getByRole('dialog', { name: 'Ordner Keller-Regal löschen?' });
  await expect(dialog).toContainText('Seine Posten bleiben im Bestand');
  await expectAccessible(page);
  await dialog.getByRole('button', { name: 'Löschen' }).click();
  await expect(dialog).toBeHidden();
  await expect(folders.getByRole('listitem')).toHaveCount(1);
});

// Nachbesserung Punkt 1: Läuft die Sitzung beim Speichern ab, steht der Entwurf nach der Anmeldung wieder im Dialog.
test('edit an entry; an expired session keeps the draft in the dialog; delete after asking', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page);
  await page.goto('/de/bestand/karten?sort=name');
  // Nur Postenzeilen: Kopfzeile und Verlaufszeilen haben keine Aktionen.
  const rows = page.getByRole('table').getByRole('row').filter({ has: page.getByRole('button', { name: /bearbeiten$/ }) });
  await expect(rows).toHaveCount(3);
  await page.getByRole('button', { name: 'Überraschung bearbeiten' }).filter({ visible: true }).first().click();
  let dialog = page.getByRole('dialog', { name: 'Überraschung bearbeiten' });
  await dialog.getByLabel('Menge').fill('7');
  await dialog.getByLabel('Notiz').fill('E2E-Entwurf');
  await expectAccessible(page);
  await page.context().clearCookies();
  await dialog.getByRole('button', { name: 'Speichern' }).click();
  await expect(page).toHaveURL(/\/de\/anmelden\?next=.*expired=1/);
  await page.getByLabel('E-Mail').fill(ADMIN_EMAIL);
  await page.getByLabel('Passwort', { exact: true }).fill(password());
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await expect(page).toHaveURL(/\/de\/bestand\/karten\?sort=name$/);
  dialog = page.getByRole('dialog', { name: 'Überraschung bearbeiten' });
  await expect(dialog.getByLabel('Menge')).toHaveValue('7');
  await expect(dialog.getByLabel('Notiz')).toHaveValue('E2E-Entwurf');
  await dialog.getByRole('button', { name: 'Speichern' }).click();
  await expect(dialog).toBeHidden();
  await expect(rows.filter({ has: page.getByRole('cell', { name: '7', exact: true }) })).toHaveCount(1);
  // Löschen fragt nach und entfernt genau einen Posten.
  await page.getByRole('button', { name: 'Überraschung löschen' }).filter({ visible: true }).first().click();
  const confirm = page.getByRole('dialog', { name: 'Überraschung löschen?' });
  await confirm.getByRole('button', { name: 'Löschen' }).click();
  await expect(confirm).toBeHidden();
  await expect(rows).toHaveCount(2);
});

// Nachbesserung Punkt 4: Nach dem letzten Posten bleibt die Historie sichtbar; die Übersicht lädt zum Eintragen ein.
test('after deleting every entry the history stays; empty states at 360 px and accessible', async ({ page }) => {
  // Löscht jeden Posten einzeln mit Neuladen; auf dem geteilten CI-Runner länger als 30 s (Läufe 40329470727, 40722984931).
  test.slow();
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page);
  for (const path of ['/de/bestand/karten', '/de/bestand/produkte']) {
    await page.goto(path);
    const remove = page.getByRole('button', { name: /löschen$/ }).filter({ visible: true });
    // Je Löschung auf die erneuerte Liste warten (router.refresh), sonst klickt die Schleife auf eine verschwindende Zeile.
    for (let left = await remove.count(); left > 0; left--) {
      await remove.first().click();
      await page.getByRole('dialog').getByRole('button', { name: 'Löschen' }).click();
      await expect(page.getByRole('dialog')).toBeHidden();
      await expect(remove).toHaveCount(left - 1);
    }
  }
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/de');
  await expect(page.getByRole('heading', { name: 'Noch nichts eingetragen' })).toBeVisible();
  // Rückmeldung Oliver 23.10.2026: je Art eine Aktion, direkt auf den passenden Teil von Eintragen.
  await expect(page.getByRole('link', { name: 'Karte hinzufügen' })).toHaveAttribute('href', '/de/hinzufuegen');
  await expect(page.getByRole('link', { name: 'Produkt hinzufügen' })).toHaveAttribute('href', '/de/hinzufuegen/produkt');
  await expectAccessible(page);
  await page.goto('/de/bestand');
  await expect(page.getByRole('heading', { name: 'Noch nichts eingetragen' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Richtwert und Einstand' })).toBeVisible();
  await expectAccessible(page);
  // Karten nur „Karte hinzufügen“, Produkte nur „Produkt hinzufügen“; die Spiel-Ansicht belegt das Spiel vor.
  for (const [path, card, sealed] of [['/de/bestand/karten', '/de/hinzufuegen', null], ['/de/bestand/produkte', null, '/de/hinzufuegen/produkt'],
    ['/de/bestand/demo-game/karten', '/de/hinzufuegen?game=demo-game', null], ['/de/bestand/demo-game', '/de/hinzufuegen?game=demo-game', '/de/hinzufuegen/produkt?game=demo-game']] as const) {
    await page.goto(path);
    await expect(page.getByRole('heading', { name: 'Noch nichts eingetragen' })).toBeVisible();
    for (const [name, href] of [['Karte hinzufügen', card], ['Produkt hinzufügen', sealed]] as const) {
      if (href) await expect(page.getByRole('link', { name })).toHaveAttribute('href', href);
      else await expect(page.getByRole('link', { name })).toHaveCount(0);
    }
    await expectAccessible(page);
  }
  await page.getByRole('link', { name: 'Produkt hinzufügen' }).click();
  await expect(page).toHaveURL(/\/de\/hinzufuegen\/produkt\?game=demo-game$/);
  await expect(page.getByLabel('Spiel')).toHaveValue('demo-game');
});

test('game view has its own address; an unknown game is not found', async ({ page }) => {
  await signIn(page);
  await page.goto('/de/bestand/demo-game');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Bestand Demo');
  const response = await page.goto('/de/bestand/kein-spiel');
  expect(response?.status()).toBe(404);
});

// Set-Filter im Bestand (Spec Karten §1): nur Sets mit eigenen Posten, in der Adresse; Summen und Hinweise bleiben die der ganzen Liste.
test('set filter: only own sets to choose, the list narrows to one set and says the notes cover the whole list', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page, 'bildschirme@example.test');
  await page.goto('/de/bestand/karten');
  const filter = page.getByRole('form', { name: 'Filter' });
  const choices = await setChoices(page, filter);
  expect(choices.slice(0, 2)).toEqual(['Alle Sets', 'Probeset (sample)']); expect(choices[2]).toMatch(/\(demo-set\)$/); expect(choices).toHaveLength(3);
  await pickSet(page, 'Probeset (sample)', filter);
  await filter.getByRole('button', { name: 'Anzeigen' }).click();
  await expect(page).toHaveURL(/\/de\/bestand\/karten\?set=/);
  const main = page.getByRole('main');
  await expect(main).toContainText('Probekarte 2');
  await expect(main).not.toContainText('Überraschungsbeutel-Sonderedition mit besonders langem Kartennamen');
  await expect(main).toContainText('nicht nur für das gewählte Set');
  // Spiel-Ansicht: derselbe Filter unter der Adresse des Spiels.
  await page.goto(`/de/bestand/demo-game/karten?set=${new URL(page.url()).searchParams.get('set')}`);
  await expect(main).toContainText('Probekarte 2');
  await expect(main).not.toContainText('Überraschungsbeutel-Sonderedition mit besonders langem Kartennamen');
  // Ein unbekanntes Set gilt als kein Filter.
  await page.goto('/de/bestand/karten?set=l_01K80000000000000000000000');
  await expect(main).toContainText('Überraschungsbeutel-Sonderedition mit besonders langem Kartennamen');
  await expect(main).not.toContainText('nicht nur für das gewählte Set');
  expect(errors).toEqual([]);
});
