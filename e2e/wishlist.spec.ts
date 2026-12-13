import { expect, test } from '@playwright/test';
import { consoleErrors, expectAccessible, signIn } from './helpers';

// Wunschliste (Spec Wunschliste §6): Herz im Katalog → Liste mit Summe → Eintragen; eigenes, leeres Konto. Prüft auch Änderung,
// „Fehlende auf die Wunschliste“ und Entfernen, axe in beiden Themes.
const ACCOUNT = 'wunsch@example.test';

// Die Tests bauen in dieser Reihenfolge auf demselben Konto auf; scheitert einer, laufen die folgenden nicht.
test.describe.configure({ mode: 'serial' });

test('heart in the catalog survives a reload, the list shows the total, a wish can be changed', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page, ACCOUNT);
  await page.goto('/de/bestand');
  await expect(page.getByRole('link', { name: /Wunschliste/ })).toContainText('0');
  await page.getByRole('link', { name: /Wunschliste/ }).click();
  await expect(page).toHaveURL(/\/de\/bestand\/wunschliste$/);
  await expect(page.getByRole('heading', { name: 'Noch nichts auf der Wunschliste' })).toBeVisible();
  await expectAccessible(page);

  // Herz an einer Karte: wirkt sofort und übersteht das Neuladen.
  await page.goto('/de/katalog/demo-game');
  await page.getByRole('link', { name: /Probeset/ }).click();
  const row = page.getByRole('row').filter({ has: page.getByRole('cell', { name: 'Probekarte 3', exact: true }) });
  const heart = row.getByRole('button', { name: 'Probekarte 3: auf die Wunschliste' });
  await expect(heart).toHaveAttribute('aria-pressed', 'false');
  await heart.click();
  await expect(heart).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await expect(row.getByRole('button', { name: 'Probekarte 3: auf die Wunschliste' })).toHaveAttribute('aria-pressed', 'true');

  // Liste: Zeile mit Merkmalen, Summe, Änderung per Dialog.
  await page.goto('/de/bestand/wunschliste');
  const wish = page.getByRole('row').filter({ hasText: 'Probekarte 3' });
  await expect(wish).toContainText('Variante egal');
  await expect(page.getByRole('region', { name: 'Summe der Wunschliste' })).toContainText('1 Eintrag');
  await wish.getByRole('button', { name: 'Probekarte 3 ändern' }).click();
  const dialog = page.getByRole('dialog', { name: 'Probekarte 3 ändern' });
  await dialog.getByLabel('Sprache').selectOption({ label: 'EN' });
  await dialog.getByLabel('Notiz').fill('Für die Sammlung');
  await expectAccessible(page);
  await dialog.getByRole('button', { name: 'Speichern' }).click();
  await expect(dialog).toBeHidden();
  await expect(wish).toContainText('Für die Sammlung');
  await expect(wish).toContainText('EN');
  await expectAccessible(page);
  expect(errors).toEqual([]);
});

// Eintragen führt vorbelegt in den Bestand; danach steht „Schon im Bestand“ an der Zeile, der Wunsch bleibt.
test('adding from the list opens the form prefilled, the wish stays and names the entry', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page, ACCOUNT);
  await page.goto('/de/bestand/wunschliste');
  const wish = page.getByRole('row').filter({ hasText: 'Probekarte 3' });
  await wish.getByRole('link', { name: 'Probekarte 3 in den Bestand eintragen' }).click();
  await expect(page).toHaveURL(/\/de\/hinzufuegen\?item=/);
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'gespeichert' })).toBeVisible();
  await page.goto('/de/bestand/wunschliste');
  await expect(page.getByRole('row').filter({ hasText: 'Probekarte 3' })).toContainText('Schon im Bestand');
  expect(errors).toEqual([]);
});

// Fehlende auf die Wunschliste: 60 Karten, eine im Bestand, die gewünschte bleibt; ein zweiter Klick legt nichts an. Entfernen am Handy als Kachel.
test('adding the missing cards twice creates them once; a wish can be removed from the tile', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page, ACCOUNT);
  await page.goto('/de/katalog/demo-game');
  await page.getByRole('link', { name: /Probeset/ }).click();
  await page.getByRole('button', { name: 'Fehlende auf die Wunschliste' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Wunschliste' })).toContainText('59 Einträge auf die Wunschliste gesetzt.');
  await page.getByRole('button', { name: 'Fehlende auf die Wunschliste' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Wunschliste' })).toContainText('Nichts Neues');
  await page.goto('/de/bestand/wunschliste?sort=name');
  await expect(page.getByRole('region', { name: 'Summe der Wunschliste' })).toContainText('60 Einträge');
  await expect(page.getByText('1–50 von 60')).toBeVisible();

  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/de/bestand/wunschliste?spiel=demo-game&sort=datum');
  const tile = page.getByRole('listitem').filter({ hasText: 'Probekarte 1' }).first();
  await expect(tile).toBeVisible();
  await expectAccessible(page);
  await tile.getByRole('button', { name: /von der Wunschliste entfernen/ }).click();
  await expect(page.getByRole('region', { name: 'Summe der Wunschliste' })).toContainText('59 Einträge');
  expect(errors).toEqual([]);
});
