import { expect, test } from '@playwright/test';
import { consoleErrors, expectAccessible, signIn } from './helpers';

// Grading (Spec Grading §5): Karte als PSA 10 eintragen → Kennzeichen sichtbar → Filter → bearbeiten → entfernen. Die nächste Karte ist nicht
// vorbelegt und bleibt ein eigener Stapel. Eigenes, leeres Konto; axe in beiden Themes, hell und dunkel.
test('a card entered as PSA 10 shows its mark, passes the filter, and its grade can be changed and removed', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page, 'grading@example.test');
  await page.goto('/de/hinzufuegen');
  await page.getByLabel('Set', { exact: true }).fill('demo-set');
  await page.getByLabel('Nummer').fill('TG29');
  await expect(page.getByRole('region', { name: 'Vorschau' })).toContainText('Überraschung');
  await page.getByLabel('Kaufpreis je Stück').fill('5');
  await page.getByText('Gegradet', { exact: true }).click();
  // Eine Note ohne Firma fällt nicht still weg: Es kommt eine Meldung, und nichts wird gespeichert.
  await page.getByLabel('Note', { exact: true }).fill('10');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByText('Firma und Note gehören zusammen')).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'gespeichert' })).toHaveCount(0);
  await page.getByLabel('Firma').selectOption('PSA');
  await page.getByLabel('Zertifikat').fill('c-1');
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'gespeichert' })).toContainText('Überraschung gespeichert, 1 ×.');
  // Nicht gemerkt: die nächste Karte ist roh, und dieselbe Karte ohne Grading wird ein eigener Stapel, ohne Rückfrage.
  await expect(page.getByLabel('Firma')).toHaveValue('');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'gespeichert' })).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Menge erhöhen?' })).toHaveCount(0);

  await page.goto('/de/bestand/karten');
  const rows = page.getByRole('row').filter({ has: page.getByRole('button', { name: /bearbeiten$/ }) });
  await expect(rows).toHaveCount(2);
  const graded = rows.filter({ hasText: 'PSA 10' });
  await expect(graded).toHaveCount(1);
  await expect(graded).toContainText('Zertifikat c-1');
  await expect(graded).toContainText('Wert ohne Grading-Aufschlag');
  await expectAccessible(page);

  await page.getByLabel('Nur gegradet').check();
  await page.getByRole('button', { name: 'Anzeigen' }).click();
  await expect(page).toHaveURL(/gegradet=1/);
  await expect(rows).toHaveCount(1);
  await expect(page.getByLabel('Nur gegradet')).toBeChecked();

  // Bearbeiten: die Felder stehen offen und vorbelegt.
  await rows.getByRole('button', { name: /bearbeiten$/ }).click();
  let dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Firma')).toBeVisible();
  await expect(dialog.getByLabel('Note', { exact: true })).toHaveValue('10');
  await dialog.getByLabel('Firma').selectOption('BGS');
  await dialog.getByLabel('Note', { exact: true }).fill('9.5');
  await dialog.getByRole('button', { name: 'Speichern' }).click();
  await expect(dialog).toBeHidden();
  await expect(rows.filter({ hasText: 'BGS 9.5' })).toHaveCount(1);

  // Entfernen: danach ist nichts mehr gegradet, der Filter zeigt die Leere, ohne Filter stehen beide Posten roh da.
  await rows.getByRole('button', { name: /bearbeiten$/ }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel('Firma').selectOption('');
  await dialog.getByRole('button', { name: 'Speichern' }).click();
  await expect(dialog).toBeHidden();
  await expect(rows).toHaveCount(0);
  await page.goto('/de/bestand/karten');
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: /BGS|PSA/ })).toHaveCount(0);
  expect(errors).toEqual([]);
});
