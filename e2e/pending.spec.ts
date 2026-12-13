import { expect, test } from '@playwright/test';
import { consoleErrors, expectAccessible, signIn } from './helpers';

// Liste „Zu klären“ (Nachtrag Abgleich §2, K3; Spec Bestellungen §4): Das Seed-Konto hat zwei offene Zeilen aus einem synthetischen Import,
// eine aus einer erfundenen Bestellung und ein zurückgehaltenes eigenes Produkt. Bestellzeile mit Datum, Preis und Notiz zuordnen, eine
// Zeile zuordnen, eine verwerfen, das Produkt zur Prüfung geben; danach verschwindet der Eintrag.
test('to resolve: match the order line and one line, discard one, send the held product for review; the entry disappears at zero', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 360, height: 740 });
  await signIn(page, 'klaeren@example.test');
  await page.goto('/de/bestand');
  const link = page.getByRole('link', { name: /Zu klären/ });
  await expect(link).toContainText('4');
  await link.click();
  await expect(page).toHaveURL(/\/de\/bestand\/zu-klaeren$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Zu klären' })).toBeVisible();
  await expect(page.getByText('Diese Zeilen konnten nicht automatisch übernommen werden', { exact: false })).toBeVisible();
  await expectAccessible(page);

  // Bestellzeile: Grund, Kaufdatum, Preis mit Währung und Notiz stehen an der Zeile; Zuordnen übernimmt sie.
  const order = page.getByRole('listitem').filter({ hasText: 'Probekarte 12' }).filter({ has: page.getByRole('button', { name: 'Zuordnen' }) });
  await expect(order).toContainText('Aus Bestellung');
  await expect(order).toContainText('Gekauft am 10.03.2026');
  await expect(order).toContainText(/Kaufpreis je Stück 3,49\s€/);
  await expect(order).toContainText('Bestellung Probeshop P-1 #1; Versand anteilig nicht enthalten');
  await order.getByRole('button', { name: 'Zuordnen' }).click();
  const orderDialog = page.getByRole('dialog');
  await expect(orderDialog.getByLabel('Name oder Set')).toHaveValue('Probekarte 12');
  await orderDialog.getByRole('button', { name: 'Suchen' }).click();
  await orderDialog.getByRole('button', { name: /^Probekarte 12\b/ }).click();
  await orderDialog.getByRole('button', { name: 'Zuordnen', exact: true }).click();
  await expect(orderDialog).toBeHidden();
  await expect(page.getByRole('listitem').filter({ hasText: 'Probekarte 12' })).toHaveCount(0);

  // Zuordnen: Suche mit dem Namen vorbelegt, Treffer wählen, Variante aus der Zeile.
  const row = page.getByRole('listitem').filter({ hasText: 'Probekarte 7' }).filter({ has: page.getByRole('button', { name: 'Zuordnen' }) });
  await expect(row).toContainText('Im Katalog nicht gefunden');
  await expect(row).toContainText('Probeset 7/60');
  await row.getByRole('button', { name: 'Zuordnen' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Name oder Set')).toHaveValue('Probekarte 7');
  await dialog.getByRole('button', { name: 'Suchen' }).click();
  await dialog.getByRole('button', { name: /^Probekarte 7\b/ }).click();
  await expect(dialog.getByLabel('Variante')).toHaveValue('plain');
  await expect(dialog.getByLabel('Menge')).toHaveValue('2');
  await expectAccessible(page);
  await dialog.getByRole('button', { name: 'Zuordnen', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('listitem').filter({ hasText: 'Probekarte 7' })).toHaveCount(0);

  // Verwerfen mit Rückfrage.
  const lost = page.getByRole('listitem').filter({ hasText: 'Synthetic Lost Card' });
  await lost.getByRole('button', { name: 'Verwerfen' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Verwerfen' }).click();
  await expect(lost).toHaveCount(0);

  // Zurückgehaltenes eigenes Produkt zur Prüfung geben; danach ist nichts mehr offen.
  const held = page.getByRole('listitem').filter({ hasText: 'Synthetic Held Box' });
  await held.getByRole('button', { name: 'Zur Prüfung geben' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Zur Prüfung geben' }).click();
  await expect(page.getByRole('heading', { name: 'Alles geklärt' })).toBeVisible();
  await page.goto('/de/bestand');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByRole('link', { name: /Zu klären/ })).toHaveCount(0);
  await page.goto('/de/bestand/karten');
  await expect(page.getByText('Probekarte 7').first()).toBeVisible();
  await expect(page.getByText('Probekarte 12').first()).toBeVisible();
  expect(errors).toEqual([]);
});
