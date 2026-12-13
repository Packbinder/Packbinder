import { expect, test } from '@playwright/test';
import { ADMIN_EMAIL, expectAccessible, password, signIn } from './helpers';

// Menü (Spec §8.1, Entscheid Oliver 23.10.2026): Übersicht, Bestand, Hinzufügen, Katalog und Prüfen (nur bei Arbeit); Einstellungen als
// Zahnrad. Am Desktop eine obere Leiste, am Handy unten mit dem Plus in der Mitte. Ob Prüfen erscheint, hängt vom Stand der
// vorigen Abläufe ab; Menüpunkt und Seite prüft entry.spec.ts.
const ROUTES = [['/de', 'Übersicht'], ['/de/bestand', 'Bestand'], ['/de/hinzufuegen', 'Hinzufügen'], ['/de/katalog', 'Katalog']] as const;

test('desktop: the menu is a bar at the top, settings behind the gear', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page);
  const nav = page.getByRole('navigation', { name: 'Hauptmenü' }).filter({ visible: true });
  const texts = await nav.getByRole('link').allInnerTexts();
  // Hinzufügen steht am Desktop immer zuletzt (Entscheid Oliver 08.11.2026); Prüfen mit Zähler nur bei offener Arbeit.
  const hasReview = texts.some(text => /^Prüfen/.test(text));
  expect(texts).toEqual(hasReview
    ? ['Übersicht', 'Bestand', 'Katalog', expect.stringMatching(/^Prüfen/), 'Hinzufügen']
    : ['Übersicht', 'Bestand', 'Katalog', 'Hinzufügen']);
  const box = await nav.boundingBox();
  expect(box!.y).toBeLessThan(40);
  const gear = page.getByRole('link', { name: 'Einstellungen' }).filter({ visible: true });
  await expect(gear).toHaveAttribute('title', 'Einstellungen');
  await gear.click();
  await expect(page).toHaveURL(/\/de\/einstellungen\/konto$/);
  await expect(gear).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('group', { name: 'Sprache', exact: true })).toHaveCount(0);
});

// Je Menüpunkt ein Ablauf: axe läuft je Seite viermal (zwei Themes, hell und dunkel); auf dem CI-Runner sprengte die
// Schleife über alle Punkte in einem Test die 30 Sekunden.
for (const [path, name] of ROUTES) {
  test(`desktop: menu item ${name} opens its page, is marked and accessible`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await signIn(page);
    if (path !== '/de') await page.goto('/de/einstellungen/konto');
    const nav = page.getByRole('navigation', { name: 'Hauptmenü' }).filter({ visible: true });
    await nav.getByRole('link', { name }).click();
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await expect(nav.getByRole('link', { name })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expectAccessible(page);
  });
}

test('phone: the menu is a bar at the bottom with the plus in the middle; the gear sits in the header', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await signIn(page);
  const bar = page.getByRole('navigation', { name: 'Hauptmenü' }).filter({ visible: true });
  expect([4, 5]).toContain(await bar.getByRole('link').count());
  // Bis zu fünf Einträge: jede Beschriftung passt in ihre Zelle, nichts liegt außerhalb der Leiste.
  for (const link of await bar.getByRole('link').all()) { const b = (await link.boundingBox())!; expect(b.x).toBeGreaterThanOrEqual(0); expect(b.x + b.width).toBeLessThanOrEqual(361); }
  const box = await bar.boundingBox();
  expect(box!.y + box!.height).toBeGreaterThan(700);
  const plus = bar.getByRole('link', { name: 'Hinzufügen', exact: true });
  const plusBox = await plus.boundingBox();
  expect(Math.abs(plusBox!.x + plusBox!.width / 2 - 180)).toBeLessThan(2);
  await plus.click();
  await expect(page).toHaveURL(/\/de\/hinzufuegen$/);
  await page.getByRole('link', { name: 'Einstellungen' }).filter({ visible: true }).click();
  await expect(page).toHaveURL(/\/de\/einstellungen\/konto$/);
  await expectAccessible(page);
});

test('without a session a page leads to sign-in and back', async ({ page }) => {
  await page.goto('/de/hinzufuegen?von=test');
  await expect(page).toHaveURL(/\/de\/anmelden\?next=%2Fde%2Fhinzufuegen%3Fvon%3Dtest$/);
  await page.getByLabel('E-Mail').fill(ADMIN_EMAIL);
  await page.getByLabel('Passwort', { exact: true }).fill(password());
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await expect(page).toHaveURL(/\/de\/hinzufuegen\?von=test$/);
});

test('/ follows the account language, otherwise the browser, otherwise English', async ({ browser, page }) => {
  // Chromium leitet Accept-Language aus der Kontext-Sprache ab.
  for (const [locale, expected] of [['en-US', '/en'], ['de-AT', '/de'], ['fr-FR', '/en']] as const) {
    const context = await browser.newContext({ locale });
    const anonymous = await context.newPage();
    await anonymous.goto('/');
    await expect(anonymous).toHaveURL(new RegExp(`${expected}/(anmelden|sign-in)\\?next=%2F${expected.slice(1)}$`));
    await context.close();
  }
  const english = await browser.newContext({ locale: 'en-US' });
  const signedIn = await english.newPage();
  await signIn(signedIn);
  await signedIn.goto('/');
  await expect(signedIn).toHaveURL(/\/de$/);
  await english.close();
  await page.close();
});

test('sign out from the account tab', async ({ page }) => {
  await signIn(page);
  await page.goto('/de/einstellungen');
  await expect(page).toHaveURL(/\/de\/einstellungen\/konto$/);
  // #94: Abmelden verwirft Entwürfe und letzte Werte des Kontos in diesem Browser.
  await page.evaluate(() => { sessionStorage.setItem('packbinder:form:probe', 'x'); localStorage.setItem('packbinder:last:probe', 'x'); });
  await page.getByRole('button', { name: 'Abmelden' }).click();
  await expect(page).toHaveURL(/\/de\/anmelden$/);
  expect(await page.evaluate(() => [...Object.keys(sessionStorage), ...Object.keys(localStorage)].filter(k => k.startsWith('packbinder:')))).toEqual([]);
  await page.goto('/de');
  await expect(page).toHaveURL(/\/de\/anmelden\?next=%2Fde$/);
});

test('invalid percent escapes in dynamic page addresses never become server errors', async ({ request }) => {
  for (const path of ['/de/bestand/x%25', '/en/catalog/x%25/cards', '/de/bestand/%E0%A4%A']) {
    expect((await request.get(path)).status(), path).toBe(404);
  }
});

test('unknown addresses return 404 without a session and show the app shell only with a session', async ({ page }) => {
  for (const path of ['/de/gibt-es-nicht', '/en/does-not-exist']) {
    const response = await page.goto(path);
    expect(response?.status(), path).toBe(404);
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await expect(page.getByRole('heading', { name: '404', exact: true })).toBeVisible();
    await expect(page.getByRole('navigation')).toHaveCount(0);
    await expect(page.getByRole('searchbox')).toHaveCount(0);
  }
  await signIn(page);
  const response = await page.goto('/de/gibt-es-nicht');
  expect(response?.status()).toBe(404);
  await expect(page.getByRole('heading', { name: '404', exact: true })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Hauptmenü' }).filter({ visible: true })).toBeVisible();
  await page.getByRole('link', { name: 'Zur Übersicht', exact: true }).click();
  await expect(page).toHaveURL(/\/de$/);
});
