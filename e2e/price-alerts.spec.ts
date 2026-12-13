import { expect, test, type Page } from '@playwright/test';
import { consoleErrors, expectAccessible, signIn } from './helpers';

// Preis-Hinweise (Spec Preis-Hinweise §4): einschalten → Kachel → Seite; Konto `hinweise@` mit einer Karte, deren Besitz vor dem Anfangstag beginnt. Die geseedeten Preise bewegen
// sich in 7 Tagen um mehr als 5 % und mehr als 1,00. Ohne Schalter weder Kachel noch Rechnung. Zielpreis: Konto `zielpreis@` ohne Posten. axe in beiden Themes, hell und dunkel.
// Die Tests bauen in dieser Reihenfolge auf; scheitert einer, laufen die folgenden nicht.
test.describe.configure({ mode: 'serial' });

test('alerts start off; the setting names a wrong threshold and saves', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page, 'hinweise@example.test');
  await expect(page.getByRole('link', { name: /Preis-Hinweis/ })).toHaveCount(0);
  await page.goto('/de/bestand/hinweise');
  await expect(page.getByRole('heading', { name: 'Preis-Hinweise sind aus' })).toBeVisible();

  await page.goto('/de/einstellungen/konto');
  const form = page.locator('#price-alerts');
  await expect(form.getByLabel('Schwelle in Prozent')).toHaveValue('20');
  await expect(form.getByLabel('Mindestbewegung je Stück')).toHaveValue('1,00');
  await form.getByLabel('Schwelle in Prozent').fill('4');
  await form.getByRole('switch', { name: 'Preis-Hinweise anzeigen' }).click();
  await form.getByRole('button', { name: 'Hinweise speichern' }).click();
  await expect(form.getByText('Die Schwelle ist eine ganze Zahl von 5 bis 500 Prozent.')).toBeVisible();
  await form.getByLabel('Schwelle in Prozent').fill('5');
  await form.getByRole('button', { name: 'Hinweise speichern' }).click();
  await expect(form.getByRole('status')).toHaveText('Gespeichert.');
  await expectAccessible(page);
  expect(errors).toEqual([]);
});

test('switched on: the tile leads to the page with the movement, per piece and without a recommendation', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page, 'hinweise@example.test');
  const tile = page.getByRole('link', { name: /1 Preis-Hinweis/ });
  await expect(tile).toBeVisible();
  await tile.click();
  await expect(page).toHaveURL(/\/de\/bestand\/hinweise$/);
  await expect(page.getByRole('heading', { name: 'Preis-Hinweise', exact: true })).toBeVisible();
  const row = page.getByRole('listitem').filter({ has: page.locator('a[href*="posten="]') });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('→');
  await expect(row).toContainText('je Stück');
  await expect(row).toContainText('%');
  await expect(row).not.toContainText('Cardmarket');
  await expect(page.locator('main')).not.toContainText(/kaufen/i);
  await expect(page.getByText(/^Preise: /)).toBeVisible();
  await expectAccessible(page);
  await row.getByRole('link').click();
  await expect(page).toHaveURL(/\/de\/bestand\/karten\?posten=/);
  expect(errors).toEqual([]);
});

const wishRow = (page: Page, name: string) => page.getByRole('row').filter({ hasText: name });
async function setTarget(page: Page, name: string, amount: string) {
  await wishRow(page, name).getByRole('button', { name: `${name} ändern` }).click();
  const dialog = page.getByRole('dialog', { name: `${name} ändern` });
  await dialog.getByLabel('Zielpreis').fill(amount);
  await dialog.getByRole('button', { name: 'Speichern' }).click();
  return dialog;
}

test('profile hobby: the field says there is no hint, and none appears', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page, 'zielpreis@example.test');
  await page.goto('/de/katalog/demo-game');
  await page.getByRole('link', { name: /Probeset/ }).click();
  for (const name of ['Probekarte 3', 'Probekarte 4']) await page.getByRole('row').filter({ has: page.getByRole('cell', { name, exact: true }) }).getByRole('button', { name: `${name}: auf die Wunschliste` }).click();
  await expect(page.getByRole('button', { name: 'Probekarte 4: auf die Wunschliste' })).toHaveAttribute('aria-pressed', 'true');
  await page.goto('/de/bestand/wunschliste');
  await wishRow(page, 'Probekarte 3').getByRole('button', { name: 'Probekarte 3 ändern' }).click();
  await expect(page.getByRole('dialog', { name: 'Probekarte 3 ändern' })).toContainText('fehlen Preise für Objekte außerhalb des Bestands');
  await page.keyboard.press('Escape');
  const dialog = await setTarget(page, 'Probekarte 3', 'abc');
  await expect(dialog.getByText(/Der Zielpreis braucht einen Betrag/)).toBeVisible();
  await dialog.getByLabel('Zielpreis').fill('1000');
  await expectAccessible(page);
  await dialog.getByRole('button', { name: 'Speichern' }).click();
  await expect(dialog).toBeHidden();
  await expect(wishRow(page, 'Probekarte 3')).toContainText('Ziel 1.000,00');
  await expect(wishRow(page, 'Probekarte 3')).not.toContainText('Zielpreis erreicht');
  expect(errors).toEqual([]);
});

// Ab Sammler gibt es Preise fremder Objekte. Wie in catalog.spec.ts: aufwärts ohne Rückfrage, abwärts mit „Nur wechseln“; danach wieder Hobby für die übrigen Dateien.
test.describe('from profile collector on', () => {
  const profile = async (page: Page, name: RegExp, down = false) => {
    await signIn(page);
    await page.goto('/de/einstellungen/verwaltung');
    await page.locator('label', { has: page.getByRole('radio', { name }) }).click();
    await page.getByRole('button', { name: 'Preisumfang übernehmen' }).click();
    if (down) await page.getByRole('dialog').getByRole('button', { name: 'Nur wechseln' }).click();
    await expect(page.getByText(down ? 'Aktuell: Hobby.' : 'Aktuell: Sammler.')).toBeVisible();
  };
  test.beforeAll(async ({ browser }) => { const page = await browser.newPage(); await profile(page, /^Sammler/); await page.close(); });
  test.afterAll(async ({ browser }) => { const page = await browser.newPage(); await profile(page, /^Hobby/, true); await page.close(); });

  test('the list shows a reached target, a target below the price stays open, the filter shows only reached ones', async ({ page }) => {
    const errors = consoleErrors(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await signIn(page, 'zielpreis@example.test');
    await page.goto('/de/bestand/wunschliste');
    await expect(wishRow(page, 'Probekarte 3')).toContainText('Zielpreis erreicht');
    await expect(wishRow(page, 'Probekarte 4')).not.toContainText('Ziel');
    await expect(await setTarget(page, 'Probekarte 4', '0,01')).toBeHidden();
    await expect(wishRow(page, 'Probekarte 4')).toContainText('Ziel 0,01');
    await expect(wishRow(page, 'Probekarte 4')).not.toContainText('Zielpreis erreicht');
    await expectAccessible(page);
    await page.getByLabel('Nur erreichte Zielpreise').check();
    await page.getByRole('button', { name: 'Anzeigen' }).click();
    await expect(page).toHaveURL(/ziel=1/);
    await expect(wishRow(page, 'Probekarte 3')).toBeVisible();
    await expect(wishRow(page, 'Probekarte 4')).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test('without any entry: no tile while off; switched on, the tile and the block of reached targets', async ({ page }) => {
    const errors = consoleErrors(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await signIn(page, 'zielpreis@example.test');
    await expect(page.getByRole('link', { name: /Preis-Hinweis/ })).toHaveCount(0);
    await page.goto('/de/einstellungen/konto');
    const form = page.locator('#price-alerts');
    await form.getByRole('switch', { name: 'Preis-Hinweise anzeigen' }).click();
    await form.getByRole('button', { name: 'Hinweise speichern' }).click();
    await expect(form.getByRole('status')).toHaveText('Gespeichert.');
    await page.goto('/de');
    await page.getByRole('link', { name: /1 Preis-Hinweis/ }).click();
    const block = page.getByRole('region', { name: 'Zielpreis erreicht' });
    await expect(block.getByRole('listitem')).toHaveCount(1);
    await expect(block).toContainText('Probekarte 3');
    await expect(block).toContainText('Ziel 1.000,00');
    await expectAccessible(page);
    await block.getByRole('link', { name: /Probekarte 3/ }).click();
    await expect(page).toHaveURL(/\/de\/bestand\/wunschliste\?ziel=1$/);
    expect(errors).toEqual([]);
  });
});
