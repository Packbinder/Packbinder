import { expect, test } from '@playwright/test';
import { consoleErrors, expectAccessible, signIn } from './helpers';

// Abschlag (Spec Abschlag §5): einschalten → der Wert der Karte im Zustand EX ändert sich → „nach Abschlag“ steht am Wert und in der Fußzeile;
// ausschalten → wieder der alte Wert. Eigenes Konto mit einer Karte; axe in beiden Themes, hell und dunkel.
test('switching the discount on changes the value and names it, switching it off restores it', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page, 'abschlag@example.test');
  await page.goto('/de/bestand/karten');
  const row = page.getByRole('row').filter({ has: page.getByRole('button', { name: /bearbeiten$/ }) });
  await expect(row).toHaveCount(1);
  // Marktwert: Die Zeile nennt die Wertquelle nur, wenn sie abweicht („Kaufpreis“).
  await expect(row).toContainText(/\d+,\d{2}\s€/);
  await expect(row).not.toContainText('Kaufpreis');
  await expect(page.getByText('nach Abschlag')).toHaveCount(0);
  const before = await row.textContent();

  await page.goto('/de/einstellungen/konto');
  const toggle = page.getByRole('switch', { name: 'Abschlag je Zustand und Sprache' });
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByLabel('EX', { exact: true })).toHaveValue('85');
  await expect(page.getByText('Sprung im Verlauf', { exact: false })).toBeVisible();
  await toggle.click();
  await page.locator('#value-rules').getByRole('button', { name: 'Bewertung speichern' }).click();
  await expect(page.locator('#value-rules').getByRole('status')).toHaveText('Gespeichert.');
  await expectAccessible(page);

  await page.goto('/de/bestand/karten');
  await expect(row).toContainText(/Marktwert .*× 85 %/);
  await expect(page.getByRole('link', { name: 'nach Abschlag' })).toHaveCount(2);
  expect(await row.textContent()).not.toBe(before);
  await expectAccessible(page);
  await page.getByRole('link', { name: 'nach Abschlag' }).first().click();
  await expect(page).toHaveURL(/einstellungen\/konto#value-rules$/);

  await page.getByRole('switch', { name: 'Abschlag je Zustand und Sprache' }).click();
  await page.locator('#value-rules').getByRole('button', { name: 'Bewertung speichern' }).click();
  await expect(page.locator('#value-rules').getByRole('status')).toHaveText('Gespeichert.');
  await page.goto('/de/bestand/karten');
  await expect(row).not.toContainText('× 85 %');
  await expect(page.getByText('nach Abschlag')).toHaveCount(0);
  expect(await row.textContent()).toBe(before);
  expect(errors).toEqual([]);
});
