import { expect, test } from '@playwright/test';
import { consoleErrors, expectAccessible, signIn } from './helpers';

// Monatsrückblick (Spec Rückblick §6): Seed-Stände im letzten abgeschlossenen Monat (10 € und 30 €) und im Monat davor (10 €). Der Test nennt keine festen Monate.
test('month value as a mean, comparison with the month before, month selection, empty month explains itself', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page, 'rueckblick@example.test');
  await page.goto('/de/bestand');
  await page.getByRole('link', { name: /Monatsrückblick/ }).click();
  await expect(page).toHaveURL(/\/de\/bestand\/rueckblick$/);
  const block = page.getByRole('region', { name: 'Monatswert' });
  await expect(block).toContainText('20,00 €');
  await expect(block).toContainText(/aus 2 von \d+ Tagen/);
  await expect(block).toContainText('+10,00 €');
  await expect(block).toContainText('+100');
  await expect(block).toContainText('Enthält Käufe und Verkäufe des Monats.');
  await expect(page.getByRole('heading', { name: 'Verkäufe des Monats' })).toBeVisible();
  await expectAccessible(page);
  // Der Monat davor hat keinen Vergleich.
  const select = page.getByLabel('Monat', { exact: true });
  await select.selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Anzeigen' }).click();
  await expect(page).toHaveURL(/monat=\d{4}-\d{2}/);
  await expect(block).toContainText('10,00 €');
  await expect(block).toContainText('kein Vergleich');
  // Ein Monat ohne Stand erklärt sich und zeigt keine 0.
  await page.goto('/de/bestand/rueckblick?monat=2001-01');
  await expect(page.getByRole('heading', { name: 'Für diesen Monat gibt es keine Stände' })).toBeVisible();
  await expect(page.getByRole('main')).not.toContainText('0,00 €');
  await expectAccessible(page);
  await page.goto('/en/collection/review');
  await expect(page.getByRole('region', { name: 'Monthly value' })).toContainText('€20.00');
  expect(errors).toEqual([]);
});
