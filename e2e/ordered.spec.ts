import { expect, test } from '@playwright/test';
import { consoleErrors, expectAccessible, signIn } from './helpers';

// Status „bestellt“ (Spec Bestellt §5): „Noch unterwegs“ eintragen → Kachel und Ansicht „Bestellt“ → zwei von drei sind da → der Rest bleibt
// bestellt, die zwei zählen zum Bestand. Eigenes, leeres Konto; axe in beiden Themes, hell und dunkel.
test('a product on the way shows in the tile and its view, and part of it can arrive', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 360, height: 740 });
  await signIn(page, 'bestellt@example.test');
  await page.goto('/de/hinzufuegen/produkt');
  await page.getByLabel('Name oder Set').fill('Synthetic Demo');
  await page.getByLabel('Name oder Set').press('Enter');
  await page.getByRole('button', { name: /Synthetic Demo Box/ }).click();
  await page.getByLabel('Kaufpreis je Stück').fill('25');
  await page.getByRole('textbox', { name: 'Menge' }).fill('3');
  await page.getByLabel('Noch unterwegs').check();
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'gespeichert' })).toContainText('Synthetic Demo Box gespeichert, 3 ×.');
  // Das Häkchen gilt nur für diesen Posten.
  await expect(page.getByLabel('Noch unterwegs')).not.toBeChecked();
  // Bestand-Oberseite: Kachel mit Stück und Summe; zählt nicht in den Bestand.
  await page.goto('/de/bestand');
  const tile = page.getByRole('region', { name: 'Bestellt' });
  await expect(tile).toContainText('3 Stück unterwegs');
  await expect(tile).toContainText('75,00 €');
  await expectAccessible(page);
  await tile.getByRole('link', { name: 'Bestellte Produkte' }).click();
  await expect(page).toHaveURL(/archiv=bestellt/);
  const row = page.getByRole('listitem').filter({ hasText: 'Synthetic Demo Box' });
  await expect(row).toContainText(/bestellt am \d{2}\.\d{2}\.\d{4}/);
  await expect(page.getByRole('button', { name: 'Synthetic Demo Box verkaufen' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Synthetic Demo Box ist eingetroffen' }).click();
  const dialog = page.getByRole('dialog', { name: 'Synthetic Demo Box ist eingetroffen' });
  await dialog.getByLabel('Wie viele sind da? (1 bis 3)').fill('2');
  await expectAccessible(page);
  await dialog.getByRole('button', { name: 'Eingetroffen', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(row).toContainText('1 ×');
  // Die zwei stehen im Bestand und zählen, einer bleibt unterwegs.
  await page.goto('/de/bestand/produkte');
  await expect(page.getByRole('listitem').filter({ hasText: 'Synthetic Demo Box' })).toContainText('2 ×');
  await page.goto('/de/bestand');
  await expect(page.getByRole('region', { name: 'Bestellt' })).toContainText('1 Stück unterwegs');
  await expectAccessible(page);
  expect(errors).toEqual([]);
});
