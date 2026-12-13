import { expect, test, type Page } from '@playwright/test';
import { consoleErrors, expectAccessible, signIn } from './helpers';

// Bilder (Spec Bilder, Abnahme E2E): Liste mit Bildern vom lokalen Bild-Testserver, Platzhalter bei Bilder aus, Foto hinzufügen; axe in
// beiden Themes. Der Schalter ist instanzweit; jeder Ablauf stellt „Bilder aus“ am Ende wieder her.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
async function setImages(page: Page, on: boolean) {
  await page.goto('/de/einstellungen/verwaltung');
  const toggle = page.getByRole('switch', { name: 'Bilder anzeigen' });
  if ((await toggle.getAttribute('aria-checked')) !== String(on)) { await toggle.click(); await expect(toggle).toHaveAttribute('aria-checked', String(on)); }
}
async function openSampleSet(page: Page) {
  await page.goto('/de/katalog/demo-game');
  await page.getByRole('link', { name: /Probeset/ }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Probeset (sample)');
}

test('images off shows placeholders; on, the list loads copies lazily, names the source and opens the large image', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page);
  try {
    await openSampleSet(page);
    await expect(page.locator('main img')).toHaveCount(0);
    await setImages(page, true);
    await expect(page.getByRole('switch', { name: 'Bilder: Testquelle' })).toHaveAttribute('aria-checked', 'true');
    await openSampleSet(page);
    const thumb = page.getByRole('button', { name: 'Bild von Probekarte 1, Probeset 1 vergrößern' }).filter({ visible: true });
    await expect(thumb.locator('img')).toHaveAttribute('loading', 'lazy');
    await expect(thumb.locator('img')).toHaveJSProperty('naturalWidth', 1);
    await expect(page.getByText('Bilder: Testquelle', { exact: true })).toBeVisible();
    await thumb.click();
    const dialog = page.getByRole('dialog', { name: 'Probekarte 1, Probeset 1' });
    await expect(dialog.getByRole('img', { name: 'Probekarte 1, Probeset 1' })).toHaveJSProperty('naturalWidth', 1);
    await expectAccessible(page);
    await page.keyboard.press('Escape');
    await expectAccessible(page);
  } finally { await setImages(page, false); }
  await openSampleSet(page);
  await expect(page.locator('main img')).toHaveCount(0);
  expect(errors).toEqual([]);
});

// K1 (Spec Karten §2, docs/proofs/2026-11-05-karten-bilder.md): Die Bestandsliste fragt das Kartenbild in der Sprache des Postens an und
// zeigt die Kopie; bisher prüfte die Probe nur die Set-Seite. Eigener Posten eines Katalogkontos, am Ende wieder gelöscht.
test('the collection card list loads the catalog image of a card in the language of the entry', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page);
  try {
    await setImages(page, true);
    await page.context().clearCookies();
    await signIn(page, 'katalog-b@example.test');
    await openSampleSet(page);
    await page.getByRole('link', { name: 'Probekarte 2 hinzufügen' }).filter({ visible: true }).click();
    await page.getByRole('button', { name: 'Speichern' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'gespeichert' })).toContainText('Probekarte 2 gespeichert');
    await page.goto('/de/bestand/karten');
    const thumb = page.getByRole('button', { name: /^Bild von Probekarte 2, Probeset 2 vergrößern$/ }).filter({ visible: true });
    await expect(thumb.locator('img')).toHaveAttribute('src', /^\/api\/images\/catalog\/[^/]+\/small\?lang=[a-z]{2}$/);
    await expect(thumb.locator('img')).toHaveJSProperty('naturalWidth', 1);
    await expect(page.getByText('Bilder: Testquelle', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Probekarte 2 löschen' }).filter({ visible: true }).first().click();
    await page.getByRole('dialog').getByRole('button', { name: 'Löschen' }).click();
    await expect(page.getByRole('main')).not.toContainText('Probekarte 2');
  } finally {
    await page.context().clearCookies();
    await signIn(page);
    await setImages(page, false);
  }
  expect(errors).toEqual([]);
});

test('own photo: the browser converts to WebP, the list shows it instead of the placeholder, removing brings the placeholder back', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page);
  await page.goto('/de/bestand/karten');
  const add = page.getByRole('button', { name: /^Foto zu .+ hinzufügen$/ }).filter({ visible: true }).first();
  const name = (await add.getAttribute('aria-label'))!.replace(/^Foto zu (.+) hinzufügen$/, '$1');
  await add.click();
  const dialog = page.getByRole('dialog', { name: 'Foto hinzufügen' });
  await expect(dialog).toContainText('entfernt dabei Ortsangaben');
  await expectAccessible(page);
  await dialog.locator('input[type="file"]').setInputFiles({ name: 'foto.png', mimeType: 'image/png', buffer: PNG });
  await expect(dialog).toHaveCount(0);
  const photo = page.locator('main img[src^="/api/photos/"]').filter({ visible: true }).first();
  await expect(photo).toHaveAttribute('src', /^\/api\/photos\//);
  await expect(photo).toHaveJSProperty('naturalWidth', 1);
  await page.getByRole('button', { name: `Foto von ${name} ersetzen oder entfernen` }).filter({ visible: true }).first().click();
  await page.getByRole('dialog', { name: 'Foto ersetzen' }).getByRole('button', { name: 'Foto entfernen' }).click();
  await expect(page.locator('main img[src^="/api/photos/"]')).toHaveCount(0);
  expect(errors).toEqual([]);
});
