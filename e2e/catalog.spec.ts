import { expect, test, type Page } from '@playwright/test';
import { consoleErrors, expectAccessible, pickSet, setChoices, setPicker, setValue, signIn, signOut } from './helpers';

// Katalog-Ansicht (Nachtrag 2026-10-23). Eigene Konten (E2E-Vorbereitung): A und B haben anfangs keine Posten, damit der Bestand
// der übrigen Abläufe unberührt bleibt. Das synthetische Set „sample“ hat 60 Karten in zwei Varianten und Preispunkte.
const A = 'katalog-a@example.test';
const B = 'katalog-b@example.test';
const SET_ALIAS = 'l_01K80000000000000000000E2E';
const UNKNOWN = 'l_01K80000000000000000000000';

async function sampleSetPath(page: Page): Promise<string> {
  await page.goto('/de/katalog/demo-game');
  return (await page.getByRole('link', { name: /Probeset/ }).getAttribute('href'))!;
}
const cardRow = (page: Page, name: string) => page.getByRole('row').filter({ has: page.getByRole('cell', { name, exact: true }) });

test('catalog → game → set → add: own state counts, the clicked card wins over a held draft for another card', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page, A);
  // Ein gehaltener Entwurf für eine andere Karte (wie beim Sprachwechsel).
  await page.goto('/de/hinzufuegen');
  await page.getByLabel('Set', { exact: true }).fill('demo-set');
  await page.getByLabel('Nummer').fill('TG29');
  // Erst die Vorschau abwarten (TCG-40): Feuert die verzögerte Suche erst während des Wechsels zum Katalog, schickt Next.js die Action an die
  // neue Seite, leitet sie intern weiter, und die Antwort ist kein RSC („An unexpected response was received from the server.“).
  await expect(page.getByRole('region', { name: 'Vorschau' })).toContainText('Überraschung');
  await page.evaluate(() => window.dispatchEvent(new Event('packbinder:persist-forms')));
  const nav = page.getByRole('navigation', { name: 'Hauptmenü' }).filter({ visible: true });
  await nav.getByRole('link', { name: 'Katalog' }).click();
  await expect(page).toHaveURL(/\/de\/katalog$/);
  await expect(nav.getByRole('link', { name: 'Katalog' })).toHaveAttribute('aria-current', 'page');
  const games = page.getByRole('list', { name: 'Spiele im Katalog' });
  await expect(games.getByRole('listitem')).toHaveCount(1);
  await expect(games).toContainText('Demo');
  await expect(games).toContainText('0 von 61 Karten');
  await games.getByRole('link').click();
  await expect(page).toHaveURL(/\/de\/katalog\/demo-game$/);
  const sets = page.getByRole('list', { name: 'Sets von Demo' }).getByRole('listitem');
  const sample = sets.filter({ hasText: 'Probeset' });
  await expect(sample).toContainText('0 von 60 Karten');
  await sample.getByRole('link').click();
  await expect(page).toHaveURL(/\/de\/katalog\/demo-game\/set\/[^/?]+-sample-set$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Probeset (sample)');
  await expect(page.getByText('1–50 von 60')).toBeVisible();
  await cardRow(page, 'Probekarte 3').getByRole('link', { name: 'Probekarte 3 hinzufügen' }).click();
  await expect(page).toHaveURL(/\/de\/hinzufuegen\?item=/);
  await expect(page.getByRole('status').filter({ hasText: 'Entwurf' })).toContainText('Du hast noch einen Entwurf für demo-set TG29.');
  await expect(page.getByLabel('Nummer')).toHaveValue('3');
  await expect(page.getByRole('region', { name: 'Vorschau' })).toContainText('Probekarte 3');
  await page.getByRole('button', { name: 'Entwurf verwerfen' }).click();
  await expect(page.getByRole('button', { name: 'Entwurf verwerfen' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'gespeichert' })).toContainText('Probekarte 3 gespeichert, 1 ×.');
  await page.goBack();
  await page.reload();
  const row = cardRow(page, 'Probekarte 3');
  await expect(row).toContainText('im Bestand: 1');
  // Preis nur für die eigene Variante (Normal); die Quelle steht klein ganz unten (Spec Preise §7.7b).
  await expect(row.getByRole('cell').nth(5)).toContainText(/Normal\s*\d+,\d\d\s€/);
  await expect(row.getByRole('cell').nth(5)).not.toContainText('Reverse');
  await expect(cardRow(page, 'Probekarte 4').getByRole('cell').nth(5)).toHaveText('');
  await expect(page.getByText('Preise: Cardmarket', { exact: true })).toBeVisible();
  await page.goto('/de/katalog');
  await expect(page.getByRole('list', { name: 'Spiele im Katalog' })).toContainText('1 von 61 Karten');
  expect(errors).toEqual([]);
});

// axe je Katalogseite als eigener Ablauf (viermal je Seite: zwei Themes, hell und dunkel); im Hinzufügen-Ablauf oben sprengte
// das auf dem CI-Runner die 30 Sekunden.
for (const [name, target] of [['catalog', '/de/katalog'], ['game', '/de/katalog/demo-game'], ['set', 'set'], ['cards', '/de/katalog/demo-game/karten'], ['products', '/de/katalog/demo-game/produkte']] as const) {
  test(`the ${name} page passes axe`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await signIn(page, A);
    await page.goto(target === 'set' ? await sampleSetPath(page) : target);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expectAccessible(page);
  });
}

// Lizenzhinweis einer Quelle (Spec Riftbound §2.1): auf jeder Katalog-Seite des eingeschalteten Spiels, ohne Bilder und Preise.
// Die Testquelle `demo-alt` trägt einen synthetischen Hinweis wie `riotgallery` den Riot-Wortlaut.
test('source notice stands in the footer of every catalog page of the game', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page, A);
  for (const target of ['/de/katalog/demo-game', 'set', '/de/katalog/demo-game/karten', '/de/katalog/demo-game/produkte', '/en/catalog/demo-game/cards']) {
    await page.goto(target === 'set' ? await sampleSetPath(page) : target);
    await expect(page.getByText(target.startsWith('/en') ? 'Synthetic source notice' : 'Synthetischer Quellhinweis', { exact: false }), target).toBeVisible();
  }
  await page.goto('/de/katalog');
  await expect(page.getByText('Synthetischer Quellhinweis', { exact: false })).toHaveCount(0);
});

// Karten als eigener Weg (Spec Karten §1): Reiter auf der Spielseite, alle Karten mit Set an der Zeile, Set-Filter, Suche, Seiten, leer.
test('cards tab: all cards of the game with their set, filter by set, search by name or number, empty result, 404 off', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page, A);
  await page.goto('/de/katalog/demo-game');
  const tabs = page.getByRole('navigation', { name: 'Ansicht im Katalog' });
  await expect(tabs.getByRole('link')).toHaveText(['Sets', 'Karten', 'Produkte']);
  await tabs.getByRole('link', { name: 'Karten' }).click();
  await expect(page).toHaveURL(/\/de\/katalog\/demo-game\/karten$/);
  await expect(tabs.getByRole('link', { name: 'Karten' })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByText('1–50 von 61')).toBeVisible();
  await pickSet(page, 'Probeset (sample)');
  await page.getByRole('button', { name: 'Anwenden' }).click();
  await expect(page).toHaveURL(/[?&]set=/);
  await expect(page.getByText('1–50 von 60')).toBeVisible();
  await page.getByRole('link', { name: 'Weiter' }).click();
  await expect(page.getByText('51–60 von 60')).toBeVisible();
  await expect(page).toHaveURL(/set=.*seite=2|seite=2.*set=/);
  // Die Zeile nennt ihr Set und führt dorthin.
  const row = page.getByRole('row').filter({ has: page.getByRole('cell', { name: 'Probekarte 60', exact: true }) });
  await row.getByRole('link', { name: 'Probeset (sample)' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Probeset (sample)');
  await page.goto('/de/katalog/demo-game/karten?q=Probekarte%207');
  await expect(page.getByText('1–1 von 1')).toBeVisible();
  await page.goto('/de/katalog/demo-game/karten?q=keine-solche-karte');
  await expect(page.getByRole('heading', { name: 'Keine Treffer' })).toBeVisible();
  await page.goto('/en/catalog/demo-game/cards?sort=name');
  await expect(page.getByRole('combobox', { name: 'Sort' })).toHaveValue('name');
  expect(errors).toEqual([]);
  for (const bad of ['/de/katalog/one-piece/karten', '/de/katalog/unbekannt/karten']) expect((await page.goto(bad))!.status(), bad).toBe(404);
});

// Katalog-Filter (Spec Katalog-Filter §2): Seltenheit bei Karten, passend zum Set; Filter überstehen das Blättern; Unbekanntes filtert nicht.
test('cards tab: rarity filters together with set and search, survives paging and falls away when the new set lacks it', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page, A);
  await page.goto('/de/katalog/demo-game/karten');
  const rarity = page.getByRole('combobox', { name: 'Seltenheit' });
  const apply = page.getByRole('button', { name: 'Anwenden' });
  await expect(rarity.getByRole('option')).toHaveText(['Alle Seltenheiten', 'Common', 'Rare']);
  await rarity.selectOption('Rare');
  await apply.click();
  await expect(page).toHaveURL(/seltenheit=Rare/);
  await expect(page.getByText('1–50 von 55')).toBeVisible();
  await page.getByRole('link', { name: 'Weiter' }).click();
  await expect(page.getByText('51–55 von 55')).toBeVisible();
  await expect(page).toHaveURL(/seite=2/);
  await expect(page).toHaveURL(/seltenheit=Rare/);
  await expect(rarity).toHaveValue('Rare');
  await pickSet(page, 'Probeset (sample)');
  await apply.click();
  await expect(page.getByText('1–50 von 55')).toBeVisible();
  await expect(rarity).toHaveValue('Rare');
  // Das andere Set hat keine Seltenheit: alle seine Karten, das Feld fällt weg, keine leere Liste.
  await pickSet(page, 'Demo Set (demo-set)');
  await apply.click();
  await expect(page.getByText('1–1 von 1')).toBeVisible();
  await expect(rarity).toHaveCount(0);
  await page.goto('/de/katalog/demo-game/karten?seltenheit=Common&q=Probekarte%201');
  await expect(page.getByText('1–2 von 2')).toBeVisible();
  await page.goto('/de/katalog/demo-game/karten?seltenheit=Common&filter=fehlend');
  await expect(rarity).toHaveValue('Common');
  await expect(page.getByRole('combobox', { name: 'Zeigen' })).toHaveValue('fehlend');
  // Englische Adresse wie die deutsche; Unbekanntes ergibt die ungefilterte Liste.
  await page.goto('/en/catalog/demo-game/cards?rarity=Rare');
  await expect(page.getByRole('combobox', { name: 'Rarity' })).toHaveValue('Rare');
  await expect(page.getByText('1–50 of 55')).toBeVisible();
  await page.goto('/de/katalog/demo-game/karten?seltenheit=gibt-es-nicht&set=gibt-es-nicht');
  await expect(rarity).toHaveValue('');
  await expect(setValue(page)).toHaveValue('');
  await expect(page.getByText('1–50 von 61')).toBeVisible();
  expect(errors).toEqual([]);
});

test('products tab: filter by category and set, „no set“; unknown values do not filter', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page, A);
  await page.goto('/de/katalog/demo-game/produkte');
  const category = page.getByRole('combobox', { name: 'Produktart' });
  const apply = page.getByRole('button', { name: 'Anwenden' });
  const box = page.getByRole('row').filter({ hasText: 'Synthetic Demo Box' });
  const long = page.getByRole('row').filter({ hasText: 'Prismatische Entwicklungsbox' });
  expect(await setChoices(page)).toEqual(['Alle Sets', 'Ohne Set', 'Probeset (sample)']);
  await expect(box).toBeVisible(); await expect(long).toBeVisible();
  await category.selectOption('booster');
  await apply.click();
  await expect(page).toHaveURL(/art=booster/);
  await expect(long).toBeVisible(); await expect(box).toHaveCount(0);
  await category.selectOption('');
  await pickSet(page, 'Probeset (sample)');
  await apply.click();
  await expect(long).toBeVisible(); await expect(box).toHaveCount(0);
  await pickSet(page, 'Ohne Set');
  await apply.click();
  await expect(page).toHaveURL(/set=none/);
  await expect(box).toBeVisible(); await expect(long).toHaveCount(0);
  await expect(setValue(page)).toHaveValue('none');
  await page.goto('/en/catalog/demo-game/sealed?type=booster&set=none');
  await expect(page.getByRole('combobox', { name: 'Product type' })).toHaveValue('booster');
  await expect(page.getByRole('heading', { name: 'No matches' })).toBeVisible();
  await page.goto('/de/katalog/demo-game/produkte?art=gibt-es-nicht&set=gibt-es-nicht');
  await expect(category).toHaveValue(''); await expect(setValue(page)).toHaveValue('');
  await expect(box).toBeVisible(); await expect(long).toBeVisible();
  expect(errors).toEqual([]);
});

test('only missing with hits behind page 1; alias address redirects; wrong, unknown and switched-off give 404', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page, A);
  const path = await sampleSetPath(page);
  await page.goto(path);
  await page.getByRole('combobox', { name: 'Zeigen' }).selectOption({ label: 'Nur fehlende' });
  await page.getByRole('button', { name: 'Anwenden' }).click();
  await expect(page).toHaveURL(/filter=fehlend/);
  await expect(page.getByText('1–50 von 59')).toBeVisible();
  await page.getByRole('link', { name: 'Weiter' }).click();
  await expect(page).toHaveURL(/filter=fehlend.*seite=2|seite=2.*filter=fehlend/);
  await expect(page.getByText('51–59 von 59')).toBeVisible();
  await expect(page.getByRole('main')).not.toContainText('Probekarte 3 ');
  await expect(cardRow(page, 'Probekarte 60')).toContainText('im Bestand: 0');
  // Alias leitet dauerhaft auf die Ziel-ID um, mit Zusatz.
  await page.goto(`/de/katalog/demo-game/set/${SET_ALIAS}`);
  await expect(page).toHaveURL(new RegExp(`${path}$`));
  await page.goto(`/en/catalog/demo-game/set/${SET_ALIAS}-old-name?filter=missing`);
  await expect(page).toHaveURL(new RegExp(`${path.replace('/de/katalog', '/en/catalog')}\\?filter=missing$`));
  for (const bad of [`/de/katalog/demo-game/set/${UNKNOWN}`, '/de/katalog/demo-game/set/kein-set', path.replace('demo-game', 'one-piece'), '/de/katalog/riftbound', '/de/katalog/one-piece', '/de/katalog/unbekannt']) {
    expect((await page.goto(bad))!.status(), bad).toBe(404);
  }
  await page.goto('/de/katalog');
  const games = page.getByRole('list', { name: 'Spiele im Katalog' });
  await expect(games).not.toContainText('One Piece');
  await expect(games).not.toContainText('Riftbound');
});

test('no price for another account’s object or another variant of the own object', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page, B);
  const path = await sampleSetPath(page);
  await page.goto(path);
  await cardRow(page, 'Probekarte 5').getByRole('link', { name: 'Probekarte 5 hinzufügen' }).click();
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'gespeichert' })).toContainText('Probekarte 5 gespeichert');
  await page.goto(path);
  await cardRow(page, 'Probekarte 3').getByRole('link', { name: 'Probekarte 3 hinzufügen' }).click();
  await page.getByRole('group', { name: 'Variante' }).getByText('Reverse Holo', { exact: true }).click();
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'gespeichert' })).toContainText('Probekarte 3 gespeichert');
  await page.goto(path);
  await expect(cardRow(page, 'Probekarte 3').getByRole('cell').nth(5)).toContainText('Reverse Holo');
  await expect(cardRow(page, 'Probekarte 3').getByRole('cell').nth(5)).not.toContainText('Normal');
  // A sieht weder B's Objekt noch B's Variante, und B's Besitz ändert A's Zahlen nicht.
  await page.context().clearCookies();
  await signIn(page, A);
  await page.goto(path);
  await expect(cardRow(page, 'Probekarte 5').getByRole('cell').nth(5)).toHaveText('');
  await expect(cardRow(page, 'Probekarte 5')).toContainText('im Bestand: 0');
  await expect(cardRow(page, 'Probekarte 3').getByRole('cell').nth(5)).not.toContainText('Reverse');
  await expect(cardRow(page, 'Probekarte 3')).toContainText('im Bestand: 1');
});

// One Piece (Spec One Piece mit Einzelkarten §2.4): Sets, Karten mit Seltenheit und Produkte wie jedes volle Spiel, Bandai-Hinweis in der Fußzeile.
const BANDAI = 'Card data from the official ONE PIECE CARD GAME card list via punk-records. ©Eiichiro Oda/Shueisha, Toei Animation; BANDAI. Packbinder is not affiliated with or endorsed by Bandai.';
test('One Piece shows sets, cards with rarity and products with the Bandai notice; it is gone again once switched off', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page);
  const toggle = async (on: boolean) => {
    await page.goto('/de/einstellungen/verwaltung');
    const sw = page.getByRole('switch', { name: 'One Piece einschalten' });
    if ((await sw.getAttribute('aria-checked')) !== String(on)) await sw.click();
    await expect(sw).toHaveAttribute('aria-checked', String(on));
  };
  await toggle(true);
  try {
    await page.goto('/de/katalog');
    await page.getByRole('list', { name: 'Spiele im Katalog' }).getByRole('link', { name: /One Piece/ }).click();
    await expect(page).toHaveURL(/\/de\/katalog\/one-piece$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Katalog: One Piece');
    await expect(page.getByRole('link', { name: /Sample Pack \[OP-01\]/ })).toBeVisible();
    await expect(page.getByText(BANDAI, { exact: true })).toBeVisible();
    await page.goto('/de/katalog/one-piece/karten');
    await expect(setPicker(page)).toBeVisible();
    await expect(page.getByRole('row').filter({ hasText: 'Sample Character' })).toContainText('? R / SP');
    await expect(page.getByRole('row').filter({ hasText: 'Sample Leader' })).toContainText('OP01-001');
    await expect(page.getByText(BANDAI, { exact: true })).toBeVisible();
    await page.goto('/de/katalog/one-piece/produkte');
    await expect(page.getByText(BANDAI, { exact: true })).toBeVisible();
    // Volles Spiel: Tabs Sets, Karten, Produkte statt der Kacheln je Kategorie eines reinen Sealed-Spiels.
    await expect(page.getByRole('navigation', { name: 'Ansicht im Katalog' }).getByRole('link')).toHaveText(['Sets', 'Karten', 'Produkte']);
    await expect(page.getByRole('list', { name: 'Fortschritt je Kategorie' })).toHaveCount(0);
    const names = page.getByRole('table').getByRole('row').locator('td:first-child');
    await expect(names).toHaveText(['Sample Booster', 'Sample Booster Box', 'Sample Starter Deck']);
    await expect(page.getByRole('row').filter({ hasText: 'Sample Starter Deck' })).toContainText('Datum unbekannt');
    // Produkte ohne Set (Spec Katalog-Filter §2): kein Set-Feld, auch mit `set=none` die ganze Liste; die Art filtert.
    await expect(setPicker(page)).toHaveCount(0);
    await page.goto('/de/katalog/one-piece/produkte?set=none');
    await expect(setPicker(page)).toHaveCount(0);
    await expect(names).toHaveText(['Sample Booster', 'Sample Booster Box', 'Sample Starter Deck']);
    await page.getByRole('combobox', { name: 'Produktart' }).selectOption({ index: 1 });
    await page.getByRole('button', { name: 'Anwenden' }).click();
    await expect(names).toHaveCount(1);
    await expectAccessible(page);
  } finally { await toggle(false); }
  expect((await page.goto('/de/katalog/one-piece/produkte'))!.status()).toBe(404);
});

// Digimon und Vanguard (Spec Digimon und Vanguard §2.2–2.4): Digimon wie One Piece mit dem Hinweis von digimoncard.io, Vanguard nur Produkte.
const DIGIMON = 'Card data from digimoncard.io. Digimon Card Game ©Akiyoshi Hongo, Toei Animation; BANDAI. Packbinder is not affiliated with or endorsed by Bandai or digimoncard.io. API: https://digimoncard.io/api-documentation';
test('Digimon shows sets, cards with set filter and rarity and the digimoncard.io notice; Vanguard only products', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page);
  const toggle = async (name: string, on: boolean) => {
    await page.goto('/de/einstellungen/verwaltung');
    const sw = page.getByRole('switch', { name: `${name} einschalten` });
    if ((await sw.getAttribute('aria-checked')) !== String(on)) await sw.click();
    await expect(sw).toHaveAttribute('aria-checked', String(on));
  };
  await toggle('Digimon', true); await toggle('Cardfight!! Vanguard', true);
  try {
    await page.goto('/de/katalog');
    await page.getByRole('list', { name: 'Spiele im Katalog' }).getByRole('link', { name: /Digimon/ }).click();
    await expect(page).toHaveURL(/\/de\/katalog\/digimon$/);
    await expect(page.getByRole('link', { name: /Sample Legend/ })).toBeVisible();
    await expect(page.getByRole('link', { name: /BT-99: Sample Booster/ })).toBeVisible();
    await expect(page.getByText(DIGIMON, { exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'https://digimoncard.io/api-documentation' })).toHaveAttribute('href', 'https://digimoncard.io/api-documentation');
    await page.goto('/de/katalog/digimon/karten');
    await expect(setPicker(page)).toBeVisible();
    await expect(page.getByRole('row').filter({ hasText: 'Sample Mega' })).toContainText('SR');
    await expect(page.getByRole('row').filter({ hasText: 'Sample Mystery' })).toContainText('?');
    await expect(page.getByRole('row').filter({ hasText: 'Sample Rookie' })).toContainText('BT9-010');
    await pickSet(page, 'BT-99: Sample Booster (CM991002)');
    await page.getByRole('button', { name: 'Anwenden' }).click();
    await expect(page.getByRole('row').filter({ hasText: 'Sample Promo' })).toBeVisible();
    await expect(page.getByRole('row').filter({ hasText: 'Sample Rookie' })).toHaveCount(0);
    await expect(page.getByText(DIGIMON, { exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'https://digimoncard.io/api-documentation' })).toHaveAttribute('href', 'https://digimoncard.io/api-documentation');
    await expectAccessible(page);
    await page.goto('/de/katalog/vanguard');
    await expect(page).toHaveURL(/\/de\/katalog\/vanguard\/produkte$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Katalog: Cardfight!! Vanguard');
    await expect(page.getByRole('list', { name: 'Fortschritt je Kategorie' }).getByRole('listitem')).toHaveCount(3);
    await expect(page.getByRole('table').getByRole('row').locator('td:first-child')).toHaveText(['Sample Vanguard Booster', 'Sample Vanguard Booster Box', 'Sample Vanguard Trial Deck']);
    await expect(page.getByText(DIGIMON, { exact: true })).toHaveCount(0);
    await expectAccessible(page);
  } finally { await toggle('Digimon', false); await toggle('Cardfight!! Vanguard', false); }
  expect((await page.goto('/de/katalog/digimon/karten'))!.status()).toBe(404);
});

test('the account switches while adding from the catalog: nothing reaches the other account', async ({ page, context }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page, A);
  const path = await sampleSetPath(page);
  await page.goto(path);
  await cardRow(page, 'Probekarte 7').getByRole('link', { name: 'Probekarte 7 hinzufügen' }).click();
  await expect(page.getByRole('region', { name: 'Vorschau' })).toContainText('Probekarte 7');
  const other = await context.newPage();
  await other.goto('/de/einstellungen/konto');
  await signOut(other);
  await signIn(other, B);
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page).toHaveURL(/accountChanged=1/);
  await expect(page.getByRole('alert').filter({ hasText: 'Du bist inzwischen mit einem anderen Konto angemeldet.' })).toBeVisible();
  await other.goto(path);
  await expect(cardRow(other, 'Probekarte 7')).toContainText('im Bestand: 0');
});

test('the global search finds catalog cards by German and English name and opens the set filtered and marked', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await signIn(page, A);
  // Karte aus dem Paket: der deutsche Name ist durchsuchbar (Paketimport legt beide Namen ins Suchfeld).
  await page.goto('/de/suche?q=Überraschung');
  await expect(page.getByRole('list', { name: 'Katalog: Demo' })).toContainText('Überraschung');
  await page.goto('/en/search?q=Sample Card 12');
  await expect(page.getByRole('list', { name: 'Catalog: Demo' }).getByRole('link', { name: /Sample Card 12/ }).first()).toBeVisible();
  await page.goto('/de/suche?q=Probekarte 12');
  await page.getByRole('list', { name: 'Katalog: Demo' }).getByRole('link', { name: /^Probekarte 12/ }).first().click();
  await expect(page).toHaveURL(/\/de\/katalog\/demo-game\/set\/[^?]+\?q=Probekarte(\+|%20)12$/);
  const list = page.getByRole('list', { name: 'Karten des Sets Probeset' });
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await expect(list.locator('mark')).toHaveText('Probekarte 12');
  await expectAccessible(page);
});

// Nachbesserung PR #46 (Gegenleser, medium): ein unvollständiger Entwurf verdrängt die Katalogauswahl nie, und ein Zusatz mit
// Prozentzeichen oder anderen Zeichen in der Set-Adresse führt auf die kanonische Form statt auf einen Serverfehler.
test('an incomplete held draft never replaces the card clicked in the catalog', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page, A);
  await page.goto('/de/hinzufuegen');
  await page.getByLabel('Set', { exact: true }).fill('sample');
  await page.evaluate(() => window.dispatchEvent(new Event('packbinder:persist-forms')));
  const path = await sampleSetPath(page);
  await page.goto(path);
  await cardRow(page, 'Probekarte 9').getByRole('link', { name: 'Probekarte 9 hinzufügen' }).click();
  // Erst die neue Seite: der Spaltenkopf „Nr.“ der Katalogseite heißt „…: Nummer aufsteigend“ und träfe sonst dieselbe Beschriftung.
  await expect(page).toHaveURL(/\/hinzufuegen/);
  await expect(page.getByLabel('Nummer')).toHaveValue('9');
  await expect(page.getByRole('region', { name: 'Vorschau' })).toContainText('Probekarte 9');
  await expect(page.getByRole('button', { name: 'Entwurf verwerfen' })).toHaveCount(0);
  // Ein angefangener Entwurf mit eigenem Inhalt (anderes Set, ohne Nummer) wird angeboten, nicht angewandt.
  await page.goto('/de/hinzufuegen');
  await page.getByLabel('Set', { exact: true }).fill('demo-set');
  await page.getByLabel('Nummer').fill('');
  await page.evaluate(() => window.dispatchEvent(new Event('packbinder:persist-forms')));
  await page.goto(path);
  await cardRow(page, 'Probekarte 9').getByRole('link', { name: 'Probekarte 9 hinzufügen' }).click();
  // Erst die neue Seite: der Spaltenkopf „Nr.“ der Katalogseite heißt „…: Nummer aufsteigend“ und träfe sonst dieselbe Beschriftung.
  await expect(page).toHaveURL(/\/hinzufuegen/);
  await expect(page.getByLabel('Nummer')).toHaveValue('9');
  await expect(page.getByLabel('Set', { exact: true })).toHaveValue('sample');
  await expect(page.getByRole('button', { name: 'Entwurf verwerfen' })).toBeVisible();
  await page.getByRole('button', { name: 'Zum Entwurf wechseln' }).click();
  await expect(page.getByLabel('Set', { exact: true })).toHaveValue('demo-set');
  expect(errors).toEqual([]);
});

test('set addresses with a percent sign, a symbol or an old suffix lead to the canonical form', async ({ page }) => {
  await signIn(page, A);
  const path = await sampleSetPath(page);
  const id = path.split('/').pop()!.split('-')[0];
  for (const suffix of ['100%25', '%E2%82%AC', 'old-name', '100%25-%25zz']) {
    const response = await page.goto(`/de/katalog/demo-game/set/${id}-${suffix}`);
    expect(response!.status(), suffix).toBe(200);
    await expect(page, suffix).toHaveURL(new RegExp(`${path}$`));
  }
});

// Set-Fortschritt (Spec Set-Fortschritt Teil A). Konto A besitzt aus dem ersten Ablauf Probekarte 3 in Normal; die Instanz läuft auf Hobby.
test('set page: „n fehlen“ opens the missing filter, the master switch counts and filters per variant, variants show owned marks', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page, A);
  const path = await sampleSetPath(page);
  await expect(page.getByRole('list', { name: 'Sets von Demo' }).getByRole('listitem').filter({ hasText: 'Probeset' })).toContainText('Master-Set: 1 von 120 Varianten');
  await page.goto(path);
  const header = page.locator('main').locator('div').filter({ has: page.getByRole('heading', { level: 1 }) }).last();
  await expect(header).toContainText('1 von 60 Karten');
  await expect(header).toContainText('Master-Set: 1 von 120 Varianten');
  // Hobby: statt eines Betrags der Hinweis auf Profil Sammler.
  await expect(header).toContainText('Kosten bis vollständig ab Profil Sammler');
  await expect(cardRow(page, 'Probekarte 3').getByRole('cell').nth(3)).toContainText('Normal, im Bestand');
  await expect(cardRow(page, 'Probekarte 3').getByRole('cell').nth(3)).toContainText('Reverse Holo');
  await expect(cardRow(page, 'Probekarte 4').getByRole('cell').nth(3)).not.toContainText('im Bestand');
  await header.getByRole('link', { name: '59 Karten fehlen' }).click();
  await expect(page).toHaveURL(/filter=fehlend$/);
  await expect(page.getByText('1–50 von 59')).toBeVisible();
  const count = page.getByRole('navigation', { name: 'Zählung' });
  await count.getByRole('link', { name: 'Master-Set' }).click();
  await expect(page).toHaveURL(/filter=fehlend&master=1$/);
  await expect(count.getByRole('link', { name: 'Master-Set' })).toHaveAttribute('aria-current', 'true');
  // Je Variante: auch Probekarte 3 fehlt (Reverse Holo), also alle 60 Karten.
  await expect(page.getByText('1–50 von 60')).toBeVisible();
  await expect(header).toContainText('Master-Set: 1 von 120 Varianten');
  await expect(header.getByRole('link', { name: '119 Varianten fehlen' })).toBeVisible();
  // Der Filter behält den Schalter.
  await page.getByRole('combobox', { name: 'Sortierung' }).selectOption({ label: 'Name A–Z' });
  await page.getByRole('button', { name: 'Anwenden' }).click();
  await expect(page).toHaveURL(/master=1/);
  await expectAccessible(page);
  await count.getByRole('link', { name: 'Karten' }).click();
  await expect(page).not.toHaveURL(/master=1/);
});

test('costs to complete from Collector on: amounts on the game and the set page; back to Hobby afterwards', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page);
  // Aufwärts ohne Rückfrage, abwärts mit Rückfrage „Nur wechseln“ (wie in settings-admin.spec.ts).
  const profile = async (name: RegExp, down = false) => {
    await page.goto('/de/einstellungen/verwaltung');
    await page.locator('label', { has: page.getByRole('radio', { name }) }).click();
    await page.getByRole('button', { name: 'Preisumfang übernehmen' }).click();
    if (down) await page.getByRole('dialog').getByRole('button', { name: 'Nur wechseln' }).click();
  };
  await profile(/^Pro/);
  await expect(page.getByText('Aktuell: Pro.')).toBeVisible();
  try {
    const path = await sampleSetPath(page);
    await expect(page.getByRole('list', { name: 'Sets von Demo' }).getByRole('listitem').filter({ hasText: 'Probeset' })).toContainText(/ab \d+\.?\d*,\d\d\s€ bis vollständig/);
    // Die Quelle der Kostensummen steht in der Fußzeile (Spec Preise §7.7b), auch ohne Listenpreise und bei leerem Filterergebnis.
    await expect(page.getByText('Preise: Cardmarket', { exact: true })).toBeVisible();
    await page.goto(path);
    await expect(page.getByText(/ab \d+\.?\d*,\d\d\s€ bis vollständig/).first()).toBeVisible();
    await expect(page.getByText('Kosten bis vollständig ab Profil Sammler')).toHaveCount(0);
    await page.goto(`${path}?q=kein-treffer&master=1`);
    await expect(page.getByText('Keine Treffer', { exact: true })).toBeVisible();
    await expect(page.getByText(/ab \d+\.?\d*,\d\d\s€ bis vollständig/).first()).toBeVisible();
    await expect(page.getByText('Preise: Cardmarket', { exact: true })).toBeVisible();
  } finally {
    await profile(/^Hobby/, true);
    await expect(page.getByText('Aktuell: Hobby.')).toBeVisible();
  }
});

test('collection by set: a head per set with value, progress and a link to the missing cards; phone width', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, A);
  await page.goto('/de/bestand/karten');
  await page.getByRole('main').locator('summary').filter({ hasText: 'Filter' }).click();
  await page.getByRole('combobox', { name: 'Sortierung' }).selectOption({ label: 'Nach Set' });
  await page.getByRole('button', { name: 'Anzeigen' }).click();
  await expect(page).toHaveURL(/sort=set/);
  const group = page.getByRole('region', { name: 'Probeset (sample)' });
  await expect(group).toContainText('1 von 60 Karten');
  await expect(group).toContainText('Master-Set: 1 von 120 Varianten');
  await expect(group).toContainText('Wert');
  await expect(group).toContainText('Kosten bis vollständig ab Profil Sammler');
  await expect(group.getByRole('listitem').filter({ hasText: 'Probekarte 3' })).toBeVisible();
  await expectAccessible(page);
  await group.getByRole('link', { name: 'Fehlende im Katalog' }).click();
  await expect(page).toHaveURL(/\/de\/katalog\/demo-game\/set\/[^?]+-sample-set\?filter=fehlend$/);
  await expect(page.getByText('1–50 von 59')).toBeVisible();
});

// Katalog korrigieren (Spec Katalog korrigieren §7, Abnahme 10): Vorschlag als Nutzer an der Katalogzeile, Bestätigung als Admin unter
// „Prüfen“, neuer Wert in der Katalogzeile; danach nimmt der Admin die Korrektur in der Verwaltung zurück (die übrigen Abläufe sehen den Ausgangsstand).
test('a user proposes a correction at the catalog row, the admin confirms it, the row shows the new value; reverting restores it', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page, B);
  const setPath = await sampleSetPath(page);
  await page.goto(`${setPath}?seite=2`);
  const row = cardRow(page, 'Probekarte 58');
  await row.getByRole('button', { name: 'Korrigieren: Probekarte 58' }).click();
  const dialog = page.getByRole('dialog', { name: 'Probekarte 58 korrigieren' });
  await dialog.getByRole('combobox', { name: 'Feld' }).selectOption({ label: 'Name (deutsch)' });
  await expect(dialog).toContainText('Heute: Probekarte 58');
  await dialog.getByRole('textbox', { name: 'Richtiger Wert' }).fill('Probekarte 58 korrigiert');
  await dialog.getByRole('textbox', { name: /Notiz/ }).fill('steht so auf der Karte');
  await expectAccessible(page);
  await dialog.getByRole('button', { name: 'Vorschlagen' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(row).toContainText('Korrektur beantragt');
  await expect(row).toContainText('Name (deutsch): Probekarte 58 korrigiert');
  // Der Admin bestätigt allein unter „Prüfen“; das Konto des Vorschlags erscheint nicht.
  await page.context().clearCookies();
  await signIn(page);
  await page.goto('/de/pruefen');
  const item = page.getByRole('region', { name: 'Katalogkorrekturen' }).getByRole('listitem').filter({ hasText: 'Probekarte 58' });
  await expect(item).toContainText('steht so auf der Karte');
  await expect(item).not.toContainText('katalog-b');
  await expectAccessible(page);
  await item.getByRole('button', { name: 'Korrektur bestätigen: Probekarte 58' }).click();
  await expect(item.getByRole('status')).toHaveText('Übernommen: Der Katalog zeigt jetzt den neuen Wert.');
  await page.goto(`${setPath}?seite=2`);
  await expect(cardRow(page, 'Probekarte 58 korrigiert')).toBeVisible();
  // Verwaltung: bestätigte Korrektur zurücknehmen stellt den Wert der Quelle her.
  await page.goto('/de/einstellungen/verwaltung/prueflisten');
  const done = page.getByRole('region', { name: 'Bestätigte Korrekturen' }).getByRole('listitem').filter({ hasText: 'Probekarte 58' });
  await expect(done).toContainText('Probekarte 58 → Probekarte 58 korrigiert');
  await done.getByRole('button', { name: /Korrektur zurücknehmen/ }).click();
  await expect(page.getByRole('region', { name: 'Bestätigte Korrekturen' })).not.toContainText('Probekarte 58');
  await page.goto(`${setPath}?seite=2`);
  await expect(cardRow(page, 'Probekarte 58')).toBeVisible();
  expect(errors).toEqual([]);
});

// Katalog sortieren nach Wert, Richtung, Spaltenköpfe, Mindestwert (Spec TCG-27 §2, §2b). Ab Sammler zeigt die Spalte fremde Preise;
// danach zurück auf Hobby (wie bei den Kosten bis vollständig).
const amounts = async (page: Page) => (await page.getByRole('table').getByRole('row').locator('td:nth-last-child(2)').allTextContents())
  .map(cell => Math.max(...(cell.match(/\d+,\d\d/g) ?? []).map(a => Number(a.replace(',', '.'))))).filter(Number.isFinite);
const ordered = (list: number[], dir: 'asc' | 'desc') => list.every((v, i) => i === 0 || (dir === 'desc' ? list[i - 1] >= v : list[i - 1] <= v));
// Genau `count` Zeilen mit Preis (wartet, bis die Liste geladen ist), jeder Betrag im Bereich der E2E-Preise (15,00 bis 18,99 €,
// `seedE2EPrices`), in der verlangten Richtung. Eine leere Liste besteht nie.
async function expectPrices(page: Page, count: number, dir?: 'asc' | 'desc'): Promise<number[]> {
  await expect.poll(async () => (await amounts(page)).length).toBe(count);
  const list = await amounts(page);
  for (const v of list) { expect(v).toBeGreaterThanOrEqual(15); expect(v).toBeLessThan(19); }
  if (dir) expect(ordered(list, dir), `${dir}: ${list.join(' ')}`).toBe(true);
  return list;
}
test('sort by value in both directions over the select and the column heads; heads keep the filters; minimum value with a note', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page);
  const profile = async (name: RegExp, down = false) => {
    await page.goto('/de/einstellungen/verwaltung');
    await page.locator('label', { has: page.getByRole('radio', { name }) }).click();
    await page.getByRole('button', { name: 'Preisumfang übernehmen' }).click();
    if (down) await page.getByRole('dialog').getByRole('button', { name: 'Nur wechseln' }).click();
  };
  await profile(/^Sammler/);
  try {
    // Tab Karten: Sortierung „Wert: höchster zuerst“, Seite 2 behält sie.
    await page.goto('/de/katalog/demo-game/karten');
    const sort = page.getByRole('combobox', { name: 'Sortierung' });
    await sort.selectOption({ label: 'Wert: höchster zuerst' });
    await page.getByRole('button', { name: 'Anwenden' }).click();
    await expect(page).toHaveURL(/sort=wert(&|$)/);
    // 61 Karten, alle mit Preis: Seite 1 hat 50, Seite 2 elf.
    const first = (await expectPrices(page, 50, 'desc'))[0];
    await page.getByRole('link', { name: 'Weiter' }).click();
    await expect(page).toHaveURL(/seite=2/); await expect(page).toHaveURL(/sort=wert(&|$)/);
    await expect(sort).toHaveValue('wert');
    expect(Math.max(...await expectPrices(page, 11, 'desc'))).toBeLessThanOrEqual(first);
    // Kopf „Stückpreis“: aktiv absteigend, Klick dreht um, nochmals Klick zurück.
    await page.goto('/de/katalog/demo-game/karten?sort=wert');
    const price = page.getByRole('columnheader', { name: /Stückpreis/ });
    await expect(price).toHaveAttribute('aria-sort', 'descending');
    await price.getByRole('link').click();
    await expect(page).toHaveURL(/sort=wert-auf/);
    await expect(price).toHaveAttribute('aria-sort', 'ascending');
    expect((await expectPrices(page, 50, 'asc'))[0]).toBeLessThanOrEqual(first);
    await price.getByRole('link').click();
    await expect(page).toHaveURL(/sort=wert(&|$)/);
    await expect(price).toHaveAttribute('aria-sort', 'descending');
    // Kopf behält Set- und Seltenheitsfilter; der Kopf „Nr.“ sortiert nach Set und Nummer.
    await page.goto('/de/katalog/demo-game/karten?seltenheit=Rare');
    await pickSet(page, 'Probeset (sample)');
    await page.getByRole('button', { name: 'Anwenden' }).click();
    await expect(page).toHaveURL(/set=/);
    await page.getByRole('columnheader', { name: /Name/ }).getByRole('link').click();
    await expect(page).toHaveURL(/sort=name/); await expect(page).toHaveURL(/seltenheit=Rare/); await expect(page).toHaveURL(/set=/);
    await expect(page.getByRole('columnheader', { name: /Name/ })).toHaveAttribute('aria-sort', 'ascending');
    await expect(page.getByRole('columnheader', { name: /Nr\./ })).not.toHaveAttribute('aria-sort');
    // Set-Seite und Produkte: Wert absteigend, Kopf „Erschienen“ dreht das Datum.
    await page.goto(`${await sampleSetPath(page)}?sort=wert`);
    await expectPrices(page, 50, 'desc');
    // Produkte nach Wert: nur die Demo-Box hat einen Preis; sie steht in beiden Richtungen vorn, die übrigen danach.
    const productNames = page.getByRole('table').getByRole('row').locator('td:first-child');
    for (const sortValue of ['wert', 'wert-auf']) {
      await page.goto(`/de/katalog/demo-game/produkte?sort=${sortValue}`);
      await expect(productNames.first(), sortValue).toHaveText('Synthetic Demo Box');
      await expectPrices(page, 1);
    }
    await expect(page.getByRole('columnheader', { name: /Stückpreis/ })).toHaveAttribute('aria-sort', 'ascending');
    await page.goto('/de/katalog/demo-game/produkte?mindestwert=10');
    await expect(page.getByText(/^Nur Produkte ab 10\s€$/)).toBeVisible();
    await expect(productNames).toHaveText(['Synthetic Demo Box']);
    await page.goto('/de/katalog/demo-game/produkte');
    await page.getByRole('columnheader', { name: /Erschienen/ }).getByRole('link').click();
    await expect(page).toHaveURL(/sort=datum-auf/);
    await expect(page.getByRole('columnheader', { name: /Erschienen/ })).toHaveAttribute('aria-sort', 'ascending');
    // Englische Adresse bedeutet dasselbe.
    await page.goto('/en/catalog/demo-game/cards?sort=value-asc');
    await expect(page.getByRole('combobox', { name: 'Sort' })).toHaveValue('value-asc');
    // Mindestwert: Hinweis über der Liste, Verweis entfernt nur den Filter; über allen Preisen keine Zeile.
    await page.goto('/de/katalog/demo-game/karten?sort=wert');
    await page.getByRole('combobox', { name: 'Mindestwert' }).selectOption('10');
    await page.getByRole('button', { name: 'Anwenden' }).click();
    await expect(page).toHaveURL(/mindestwert=10/);
    await expect(page.getByText(/^Nur Karten ab 10\s€$/)).toBeVisible();
    // Alle 61 Karten kosten mindestens 15 €: der Filter behält jede, die Seite zeigt 50 mit Preis.
    await expect(page.getByText('1–50 von 61')).toBeVisible();
    await expectPrices(page, 50, 'desc');
    await page.goto('/de/katalog/demo-game/karten?mindestwert=100');
    await expect(page.getByRole('heading', { name: 'Keine Treffer' })).toBeVisible();
    await page.getByRole('link', { name: 'Filter entfernen' }).click();
    await expect(page).not.toHaveURL(/mindestwert/);
    await expect(page.getByText('1–50 von 61')).toBeVisible();
  } finally {
    await profile(/^Hobby/, true);
    await expect(page.getByText('Aktuell: Hobby.')).toBeVisible();
  }
  // Hobby: kein Feld Mindestwert, ein Parameter in der Adresse wirkt nicht.
  await page.goto('/de/katalog/demo-game/karten?mindestwert=100');
  await expect(page.getByRole('combobox', { name: 'Mindestwert' })).toHaveCount(0);
  await expect(page.getByText('1–50 von 61')).toBeVisible();
  expect(errors).toEqual([]);
});

// Set-Auswahl mit Suche (Spec TCG-27 §2a): Tippen grenzt ein (auch ohne Akzente, nach Code), Tastatur, Esc gibt den Fokus zurück, Enter
// schickt nicht ab; „Anwenden“ filtert mit derselben Adresse wie bisher. axe auch mit geöffneter Liste.
test('set search: typing narrows, keyboard picks, Enter does not submit, Escape returns focus; axe with the list open', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page, A);
  await page.goto('/de/katalog/demo-game/karten');
  const picker = setPicker(page);
  // Der Knopf nennt Beschriftung und gewählten Eintrag (Gegenlesen TCG-27).
  await expect(picker).toHaveAccessibleName('Set Alle Sets');
  await picker.focus();
  await page.keyboard.press('ArrowDown');
  const search = page.getByRole('combobox', { name: 'Set suchen' });
  await expect(search).toBeFocused();
  await expect(page.getByRole('listbox').getByRole('option')).toHaveText(['Alle Sets', 'Probeset (sample)', 'Demo Set (demo-set)']);
  await expectAccessible(page);
  await search.fill('SAMPLE');
  await expect(page.getByRole('listbox').getByRole('option')).toHaveText(['Alle Sets', 'Probeset (sample)']);
  await search.fill('xyz');
  await expect(page.getByText('Kein Set gefunden')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(picker).toBeFocused();
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await page.keyboard.press('Enter');
  await search.fill('probe');
  await page.keyboard.press('ArrowDown');
  await expect(search).toHaveAttribute('aria-activedescendant', /.+/);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/karten$/);
  await expect(picker).toBeFocused(); await expect(picker).toHaveText('Probeset (sample)');
  await expect(picker).toHaveAccessibleName('Set Probeset (sample)');
  await page.getByRole('button', { name: 'Anwenden' }).click();
  await expect(page).toHaveURL(/[?&]set=/);
  await expect(page.getByText('1–50 von 60')).toBeVisible();
  expect(errors).toEqual([]);
});
