import { expect, test, type Page } from '@playwright/test';
import { ADMIN_EMAIL, consoleErrors, expectAccessible, password, sessionStorageText, signIn } from './helpers';

// M5b2 (Plan M5, B2a und B3). Läuft nach collection.spec.ts (alphabetisch): jene prüft das Konto ohne Posten.

// Prüfen ist ein Menüpunkt (Entscheid Oliver 23.10.2026): ein neues Konto sieht ihn nicht; direkt aufgerufen erklärt die Seite,
// wann es mitprüfen darf, mit dem eigenen Stand und ohne fremde Zahlen. Die alte Adresse unter Eintragen leitet um.
test('review: a new account has no menu item; the page explains when it may help, with its own progress', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 360, height: 740 });
  await signIn(page, 'neu@example.test');
  await expect(page.getByRole('navigation', { name: 'Hauptmenü' }).filter({ visible: true }).getByRole('link', { name: /Prüfen/ })).toHaveCount(0);
  await page.goto('/de/hinzufuegen');
  await expect(page.getByRole('navigation', { name: 'Was trägst du ein?' }).getByRole('link')).toHaveText(['Karte', 'Produkt']);
  await page.goto('/de/eintragen/pruefen');
  await expect(page).toHaveURL(/\/de\/pruefen$/);
  await expect(page.getByRole('heading', { name: 'Mitprüfen kannst du bald' })).toBeVisible();
  await expect(page.getByRole('main')).toContainText('mindestens 14 Tage alt ist und mindestens 5 Posten');
  await expect(page.getByRole('main')).toContainText('Dein Stand: noch 14 Tage, 0 von 5 Posten.');
  await expect(page.getByRole('button', { name: /bestätigen/i })).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Einträge zum Prüfen' })).toHaveCount(0);
  await expectAccessible(page);
  await page.goto('/en/add/review');
  await expect(page).toHaveURL(/\/en\/review$/);
  await expect(page.getByRole('main')).toContainText('Your progress: 14 days to go, 0 of 5 entries.');
  expect(errors).toEqual([]);
});

/** Tab, bis das Element mit der ID den Fokus hat (nur Tastatur). */
async function tabTo(page: Page, id: string) {
  for (let i = 0; i < 40; i++) {
    if (await page.evaluate(target => document.activeElement?.id === target, id)) return;
    await page.keyboard.press('Tab');
  }
  throw new Error(`Fokus erreicht #${id} nicht`);
}

test('card at 360 px with only Tab, Enter and Esc: Enter saves and stays open, same details ask to increase the quantity', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 360, height: 740 });
  await signIn(page);
  await page.goto('/de/hinzufuegen');
  await expect(page.getByLabel('Set', { exact: true })).toBeVisible();
  await tabTo(page, 'set');
  await page.keyboard.type('demo-set');
  await tabTo(page, 'number');
  await page.keyboard.type('TG29');
  await expect(page.getByRole('region', { name: 'Vorschau' })).toContainText('Überraschung');
  const picture = page.getByRole('region', { name: 'Vorschau' }).locator(':scope > div > :first-child');
  expect((await picture.boundingBox())!.width).toBeGreaterThanOrEqual(120);
  await tabTo(page, 'card-price');
  await page.keyboard.type('0');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('status').filter({ hasText: 'gespeichert' })).toHaveText('Überraschung gespeichert, 1 ×. Weiter mit der nächsten Nummer.');
  await expect(page.getByLabel('Nummer')).toBeFocused();
  await expectAccessible(page);
  // Gleiche Merkmale: Rückfrage; Esc bricht ab, nichts wird angelegt.
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Menge erhöhen?' });
  await expect(dialog).toContainText('schon 1 × im Bestand');
  await expect(dialog).toContainText('auf 2 steigen');
  await expectAccessible(page);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(page.getByLabel('Nummer')).toBeFocused();
  // Noch einmal: Enter bestätigt „Menge erhöhen“.
  await page.keyboard.press('Enter');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Menge erhöhen' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('status').filter({ hasText: 'gespeichert' })).toContainText('Überraschung gespeichert, 2 ×.');
  // Ein Posten mit Menge 2, kein doppelter Posten; geschenkt (0 €) bleibt 0 €.
  await page.goto('/de/bestand/karten');
  const tiles = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Überraschung' }) });
  await expect(tiles).toHaveCount(1);
  await expect(tiles).toContainText('2 ×');
  // Letzte Werte: Set und Kaufpreis sind vorbelegt; localStorage hält nur Merkmale, kein Passwort.
  await page.goto('/de/hinzufuegen');
  await expect(page.getByLabel('Set', { exact: true })).toHaveValue('demo-set');
  await expect(page.getByLabel('Kaufpreis je Stück')).toHaveValue('0');
  const stored = await page.evaluate(() => Object.keys(localStorage).map(k => `${k}=${localStorage.getItem(k)}`).join('\n'));
  expect(stored).toContain('packbinder:last:card:');
  expect(stored).not.toContain(process.env.TEST_PASSWORD!);
  expect(stored).not.toMatch(/password|email|number/i);
  expect(errors).toEqual([]);
});

test('unknown number names set and number at the field', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await signIn(page);
  await page.goto('/de/hinzufuegen');
  await page.getByLabel('Set', { exact: true }).fill('demo-set');
  await page.getByLabel('Nummer').fill('999');
  await page.getByLabel('Nummer').press('Enter');
  await expect(page.getByText('Im Set demo-set gibt es keine Nummer 999.')).toBeVisible();
  await expect(page.getByLabel('Nummer')).toBeFocused();
});

test('sealed without a hit: create an own product, then save it', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 360, height: 740 });
  await signIn(page);
  await page.goto('/de/hinzufuegen/produkt');
  await page.getByLabel('Name oder Set').fill('Kellerkiste');
  await page.getByLabel('Name oder Set').press('Enter');
  await expect(page.getByText('Kein Treffer für „Kellerkiste“', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Link zur Produktseite bei Cardmarket')).toBeVisible();
  await expectAccessible(page);
  await page.getByLabel('Kategorie').selectOption({ label: 'Tin' });
  await page.getByRole('button', { name: 'Produkt anlegen' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'eigenes Produkt' })).toHaveText('Als eigenes Produkt angelegt: Kellerkiste. Es bleibt privat, bis es bestätigt ist.');
  await expect(page.getByText('Ausgewählt: Kellerkiste')).toBeVisible();
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'gespeichert' })).toHaveText('Kellerkiste gespeichert, 1 ×.');
  // Jetzt findet die Suche das eigene Produkt, markiert.
  await page.getByLabel('Name oder Set').fill('Keller');
  await page.getByLabel('Name oder Set').press('Enter');
  await expect(page.getByRole('button', { name: /Kellerkiste/ })).toContainText('eigenes Produkt');
  expect(errors).toEqual([]);
});

test('a product link finds the catalog item; a unique link outside the catalog and an unknown link are shown as such', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page);
  await page.goto('/de/hinzufuegen/produkt');
  const link = async (slug: string) => {
    await page.getByLabel('Name oder Set').fill(`Nichts ${slug}`);
    await page.getByLabel('Name oder Set').press('Enter');
    await page.getByLabel('Link zur Produktseite bei Cardmarket').fill(`https://www.cardmarket.com/de/Demo/Products/Box-Sets/${slug}`);
    await page.getByRole('button', { name: 'Link einfügen' }).click();
  };
  await link('Synthetic-Demo-Box');
  await expect(page.getByRole('status').filter({ hasText: 'Katalog' })).toHaveText('Gefunden im Katalog: Synthetic Demo Box');
  await expect(page.getByText('Ausgewählt: Synthetic Demo Box')).toBeVisible();
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'gespeichert' })).toHaveText('Synthetic Demo Box gespeichert, 1 ×.');
  await link('Synthetic-Demo-Tin');
  await expect(page.getByRole('status').filter({ hasText: 'Zugeordnet' })).toContainText('Zugeordnet, aber noch nicht im Katalog: Synthetic Demo Tin.');
  await link('Unknown-Box');
  await expect(page.getByRole('status').filter({ hasText: 'Noch offen' })).toContainText('Noch offen: Der Link passt zu keinem Katalog-Eintrag.');
  // Die Suche findet das Katalog-Objekt auch direkt.
  await page.getByLabel('Name oder Set').fill('Synthetic Demo');
  await page.getByLabel('Name oder Set').press('Enter');
  await expect(page.getByRole('button', { name: /Synthetic Demo Box/ })).toBeVisible();
});

// Seit dem Entscheid Oliver 23.10.2026 wechselt die Sprache nur über das Konto; hier bleibt der Sitzungsablauf.
test('an expired session keeps the card being entered', async ({ page, context }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await signIn(page);
  await page.goto('/en/add');
  await page.getByLabel('Set', { exact: true }).fill('demo-set');
  await page.getByLabel('Number').fill('TG29');
  await page.getByLabel('Purchase price per item').fill('3,50');
  await expect(page.getByLabel('Number')).toHaveValue('TG29');
  await expect(page.getByLabel('Purchase price per item')).toHaveValue('3,50');
  await context.clearCookies();
  await page.getByLabel('Number').press('Enter');
  await expect(page).toHaveURL(/\/en\/sign-in\?next=%2Fen%2Fadd&expired=1$/);
  await page.getByLabel('Email').fill(ADMIN_EMAIL);
  await page.getByLabel('Password', { exact: true }).fill(password());
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(/\/en\/add$/);
  await expect(page.getByLabel('Number')).toHaveValue('TG29');
  await expect(page.getByLabel('Purchase price per item')).toHaveValue('3,50');
});

const SECOND_EMAIL = 'zweit@example.test';
/** Auf der Anmeldeseite (nach abgelaufener Sitzung) als das genannte Konto anmelden. */
async function signInHere(page: Page, email: string) {
  await page.getByLabel('E-Mail').fill(email);
  await page.getByLabel('Passwort', { exact: true }).fill(password());
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
}

// Nachbesserung PR #38 (high): Ein Entwurf bleibt beim Konto, das ihn angelegt hat, auch über Sitzungsablauf und Anmeldung
// eines anderen Kontos hinweg; für Eintragen (eigener Zustand) und Einstellungen (gemeinsamer Formularspeicher).
test('a draft never changes the account: B sees nothing of A after A’s session ends, and the other way round', async ({ page, context }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await signIn(page);
  await page.goto('/de/hinzufuegen');
  await page.getByLabel('Set', { exact: true }).fill('demo-set');
  await page.getByLabel('Nummer').fill('TG29');
  await page.getByLabel('Kaufpreis je Stück').fill('7,77');
  await context.clearCookies();
  await page.getByLabel('Nummer').press('Enter');
  await expect(page).toHaveURL(/\/de\/anmelden\?next=%2Fde%2Fhinzufuegen&expired=1$/);
  await signInHere(page, SECOND_EMAIL);
  await expect(page).toHaveURL(/\/de\/hinzufuegen$/);
  await expect(page.getByLabel('Nummer')).toHaveValue('');
  await expect(page.getByLabel('Kaufpreis je Stück')).toHaveValue('');
  await page.getByLabel('Nummer').press('Enter');
  await expect(page.getByRole('status').filter({ hasText: 'gespeichert' })).toHaveCount(0);
  expect(await sessionStorageText(page)).not.toContain('7,77');
  // Umgekehrt, über den gemeinsamen Formularspeicher: B wählt ein Land, Sitzung endet, A meldet sich an.
  await page.goto('/de/einstellungen/konto');
  await page.getByRole('combobox', { name: 'Land' }).selectOption('AT');
  await context.clearCookies();
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(page).toHaveURL(/\/de\/anmelden\?next=%2Fde%2Feinstellungen%2Fkonto&expired=1$/);
  await signInHere(page, ADMIN_EMAIL);
  await expect(page).toHaveURL(/\/de\/einstellungen\/konto$/);
  await expect(page.getByRole('combobox', { name: 'Land' })).toHaveValue('DE');
  // Und B's Eintragen-Entwurf erreicht A nicht.
  await page.goto('/de/hinzufuegen');
  await page.getByLabel('Set', { exact: true }).fill('demo-set');
  await page.getByLabel('Nummer').fill('TG29');
  await page.getByLabel('Kaufpreis je Stück').fill('8,88');
  await context.clearCookies();
  await page.getByLabel('Nummer').press('Enter');
  await expect(page).toHaveURL(/\/de\/anmelden\?next=%2Fde%2Fhinzufuegen&expired=1$/);
  await signInHere(page, SECOND_EMAIL);
  await expect(page).toHaveURL(/\/de\/hinzufuegen$/);
  await expect(page.getByLabel('Nummer')).toHaveValue('');
  await expect(page.getByLabel('Kaufpreis je Stück')).toHaveValue('');
});

// Nachbesserung PR #38 (medium): Sealed hält Auswahl, Treffer, Ergebnis und die Felder „Produkt anlegen“ und „Link einfügen“.
test('sealed keeps the chosen product and the purchase price across an expired session', async ({ page, context }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await signIn(page);
  await page.goto('/en/add/sealed');
  await page.getByLabel('Name or set').fill('Synthetic Demo');
  await page.getByLabel('Name or set').press('Enter');
  await page.getByRole('button', { name: /Synthetic Demo Box/ }).click();
  await page.getByLabel('Purchase price per item').fill('5,55');
  await expect(page.getByText('Chosen: Synthetic Demo Box')).toBeVisible();
  await expect(page.getByRole('button', { name: /Synthetic Demo Box/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('Purchase price per item')).toHaveValue('5,55');
  await context.clearCookies();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page).toHaveURL(/\/en\/sign-in\?next=%2Fen%2Fadd%2Fsealed&expired=1$/);
  await page.getByLabel('Email').fill(ADMIN_EMAIL);
  await page.getByLabel('Password', { exact: true }).fill(password());
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(/\/en\/add\/sealed$/);
  await expect(page.getByText('Chosen: Synthetic Demo Box')).toBeVisible();
  await expect(page.getByLabel('Purchase price per item')).toHaveValue('5,55');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'saved' })).toHaveText('Synthetic Demo Box saved, 1 ×.');
});

test('sealed keeps an own product being created and a pasted link across an expired session', async ({ page, context }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await signIn(page);
  await page.goto('/en/add/sealed');
  await page.getByLabel('Name or set').fill('Kellerschrank');
  await page.getByLabel('Name or set').press('Enter');
  await page.getByLabel('Product name').fill('Kellerschrank groß');
  await page.getByLabel('Category').selectOption({ label: 'Tin' });
  await page.getByLabel('Product language').selectOption('de');
  await page.getByLabel('Link to the product page on Cardmarket').fill('https://www.cardmarket.com/de/Demo/Products/Box-Sets/Unknown-Shelf');
  const kept = async () => {
    await expect(page.getByLabel('Product name')).toHaveValue('Kellerschrank groß');
    await expect(page.getByLabel('Category')).toHaveValue('tin');
    await expect(page.getByLabel('Product language')).toHaveValue('de');
    await expect(page.getByLabel('Link to the product page on Cardmarket')).toHaveValue('https://www.cardmarket.com/de/Demo/Products/Box-Sets/Unknown-Shelf');
  };
  await kept();
  await context.clearCookies();
  await page.getByRole('button', { name: 'Create product' }).click();
  await expect(page).toHaveURL(/\/en\/sign-in\?next=%2Fen%2Fadd%2Fsealed&expired=1$/);
  await page.getByLabel('Email').fill(ADMIN_EMAIL);
  await page.getByLabel('Password', { exact: true }).fill(password());
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(/\/en\/add\/sealed$/);
  await kept();
  await page.getByRole('button', { name: 'Create product' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'own product' })).toContainText('Created as your own product: Kellerschrank groß.');
});

// Nachbesserung PR #38 (low): ein berechtigtes Konto (E2E-Zweitkonto, synthetisch zurückdatiert) bestätigt im Browser.
test('an eligible account confirms another account’s product, and the result stays visible', async ({ page }) => {
  const errors = consoleErrors(page);
  // #25: In der oberen Leiste überdeckt das Suchfeld den Menüpunkt „Prüfen“ bei keiner Desktop-Breite.
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page, SECOND_EMAIL);
  for (const width of [768, 1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    const link = await page.getByRole('navigation', { name: 'Hauptmenü' }).filter({ visible: true }).getByRole('link', { name: /^Prüfen/ }).boundingBox();
    const field = await page.getByRole('searchbox').filter({ visible: true }).boundingBox();
    expect(link!.x + link!.width, `${width} px`).toBeLessThanOrEqual(field!.x);
    expect(field!.width, `${width} px`).toBeGreaterThanOrEqual(96);
  }
  await page.setViewportSize({ width: 360, height: 740 });
  // Menüpunkt mit Zähler, weil im eigenen Spiel etwas offen ist (Entscheid Oliver 23.10.2026).
  const review = page.getByRole('navigation', { name: 'Hauptmenü' }).filter({ visible: true }).getByRole('link', { name: /^Prüfen/ });
  await expect(review).toHaveAccessibleName(/^Prüfen (1 offener Eintrag|(?!1 )\d+ offene Einträge)$/);
  await review.click();
  await expect(page).toHaveURL(/\/de\/pruefen$/);
  const item = page.getByRole('listitem').filter({ hasText: 'Kellerkiste' });
  await expect(item).toBeVisible();
  await expectAccessible(page);
  await item.getByRole('button', { name: 'Kellerkiste bestätigen' }).click();
  await expect(item.getByRole('status')).toHaveText(/Bestätigt|gezählt/);
  await expect(item.getByRole('button')).toHaveCount(0);
  expect(errors).toEqual([]);
});

// Entscheid Oliver 22.10.2026: Der Admin bestätigt allein, auch eigene Produkte, ohne Mindestalter und Mindestposten.
test('the admin confirms an own product alone in the review tab', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page);
  await page.goto('/de/pruefen');
  const item = page.getByRole('listitem').filter({ hasText: 'Kellerschrank groß' });
  await expect(item).toBeVisible();
  await item.getByRole('button', { name: 'Kellerschrank groß bestätigen' }).click();
  await expect(item.getByRole('status')).toHaveText('Bestätigt: Der Eintrag steht jetzt im Katalog.');
  await expectAccessible(page);
});

// Nachbesserung PR #38 (high, zweite Runde): Ein Formular, das für A gerendert wurde, schreibt nie in B's Konto, auch wenn
// in einem anderen Tab A ab- und B angemeldet wurde. Der Server vergleicht die Kontokennung vor dem Kern (ACCOUNT_CHANGED).
test('forms rendered for A never write into B’s account after an account switch in another tab', async ({ page, context }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page);
  await page.goto('/de/hinzufuegen');
  await page.getByLabel('Set', { exact: true }).fill('demo-set');
  await page.getByLabel('Nummer').fill('TG29');
  await page.getByLabel('Kaufpreis je Stück').fill('6,66');
  await expect(page.getByRole('region', { name: 'Vorschau' })).toContainText('Überraschung');
  const sealed = await context.newPage();
  await sealed.goto('/de/hinzufuegen/produkt');
  await sealed.getByLabel('Name oder Set').fill('Synthetic Demo');
  await sealed.getByLabel('Name oder Set').press('Enter');
  await sealed.getByRole('button', { name: /Synthetic Demo Box/ }).click();
  await sealed.getByLabel('Kaufpreis je Stück').fill('4,44');
  const settings = await context.newPage();
  await settings.goto('/de/einstellungen/konto');
  await settings.getByRole('combobox', { name: 'Land' }).selectOption('AT');
  // Anderer Tab: A ab-, B anmelden.
  const other = await context.newPage();
  await other.goto('/de/einstellungen/konto');
  await other.getByRole('button', { name: 'Abmelden' }).click();
  await expect(other).toHaveURL(/\/de\/anmelden/);
  await signIn(other, SECOND_EMAIL);
  const notice = 'Du bist inzwischen mit einem anderen Konto angemeldet.';
  await page.getByLabel('Nummer').press('Enter');
  await expect(page).toHaveURL(/accountChanged=1/);
  await expect(page.getByRole('alert').filter({ hasText: notice })).toBeVisible();
  await expect(page.getByLabel('Kaufpreis je Stück')).toHaveValue('');
  await sealed.getByRole('button', { name: 'Speichern' }).click();
  await expect(sealed).toHaveURL(/accountChanged=1/);
  await expect(sealed.getByRole('alert').filter({ hasText: notice })).toBeVisible();
  await settings.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(settings).toHaveURL(/accountChanged=1/);
  await expect(settings.getByRole('alert').filter({ hasText: notice })).toBeVisible();
  // Bei B ist nichts davon angekommen.
  await other.goto('/de/einstellungen/konto');
  await expect(other.getByRole('combobox', { name: 'Land' })).toHaveValue('DE');
  await other.goto('/de/bestand/karten');
  await expect(other.getByRole('main')).not.toContainText('6,66');
  await other.goto('/de/bestand/produkte');
  await expect(other.getByRole('main')).not.toContainText('Synthetic Demo Box');
});

// Nachbesserung PR #38 (high, dritte Runde): Eine verzögerte Antwort eines alten Formulars löst nach dem Kontowechsel
// router.refresh() aus. Der Kartenentwurf von A darf dadurch nie die Kennung von B bekommen und bei B speichern.
test('a late refresh after an account switch never binds A’s card to B', async ({ page, context }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page);
  await page.goto('/de/bestand');
  // Die Ordner-Action läuft sofort als A; nur ihre Antwort wird bis nach dem Kontowechsel zurückgehalten.
  let fetched!: () => void; const done = new Promise<void>(resolve => { fetched = resolve; });
  let release!: () => void; const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/de/bestand', async route => {
    if (route.request().method() !== 'POST') return route.continue();
    const response = await route.fetch();
    fetched();
    await held;
    await route.fulfill({ response });
  });
  const folders = page.getByRole('region', { name: 'Ordner' });
  await folders.getByLabel('Neuer Ordner').fill('Spät');
  await folders.getByRole('button', { name: 'Anlegen' }).click();
  await done;
  await page.getByRole('link', { name: 'Hinzufügen', exact: true }).first().click();
  await expect(page).toHaveURL(/\/de\/hinzufuegen$/);
  await page.getByLabel('Set', { exact: true }).fill('demo-set');
  await page.getByLabel('Nummer').fill('TG29');
  await page.getByLabel('Kaufpreis je Stück').fill('9,73');
  await expect(page.getByRole('region', { name: 'Vorschau' })).toContainText('Überraschung');
  // Anderer Tab: A ab-, B anmelden; dann die alte Antwort freigeben (router.refresh im ersten Tab).
  const other = await context.newPage();
  await other.goto('/de/einstellungen/konto');
  await other.getByRole('button', { name: 'Abmelden' }).click();
  await expect(other).toHaveURL(/\/de\/anmelden/);
  await signIn(other, SECOND_EMAIL);
  release();
  // Prove the refresh clears the old draft before any submission can hit ACCOUNT_CHANGED.
  await expect(page.getByLabel('Kaufpreis je Stück')).toHaveValue('');
  await page.waitForLoadState('networkidle');
  await other.goto('/de/bestand/karten');
  await expect(other.getByRole('main')).not.toContainText('9,73');
});
