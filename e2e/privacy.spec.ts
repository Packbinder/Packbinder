import { expect, test, type Page } from '@playwright/test';
import { consoleErrors, expectAccessible, signIn } from './helpers';

// Privatmodus (Spec Privatmodus §6): Schalter wirkt sofort und übersteht das Neuladen; der erste Aufruf kommt schon verdeckt vom Server.
const ACCOUNT = 'privat@example.test';
const toggle = (page: Page) => page.getByRole('button', { name: 'Privatmodus' }).filter({ visible: true });
const root = (page: Page) => page.locator('html');

test('hides purchase amounts by CSS, keeps market values, survives a reload, axe stays clean, and off restores everything', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page, ACCOUNT);
  // Zwei Boxen zu je 25 €; eine für 40 € verkauft.
  await page.goto('/de/hinzufuegen/produkt');
  await page.getByLabel('Name oder Set').fill('Synthetic Demo');
  await page.getByLabel('Name oder Set').press('Enter');
  await page.getByRole('button', { name: /Synthetic Demo Box/ }).click();
  await page.getByLabel('Kaufpreis je Stück').fill('25');
  await page.getByRole('textbox', { name: 'Menge' }).fill('2');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'gespeichert' })).toBeVisible();
  await page.goto('/de/bestand/produkte');
  await page.getByRole('button', { name: 'Synthetic Demo Box verkaufen' }).filter({ visible: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Synthetic Demo Box verkaufen' });
  await dialog.getByLabel('Wie viele verkaufst du? (1 bis 2)').fill('1');
  await dialog.getByLabel('Verkaufspreis je Stück').fill('40');
  await dialog.getByRole('button', { name: 'Verkaufen', exact: true }).click();
  await expect(dialog).toBeHidden();

  // Ohne Cookie: unverändert.
  await expect(root(page)).not.toHaveAttribute('data-privacy');
  const row = page.getByRole('row').filter({ hasText: 'Synthetic Demo Box' });
  await expect(row.getByText('25,00 €').first()).toBeVisible();
  await expect(toggle(page)).toHaveAttribute('aria-pressed', 'false');

  // An: sofort verdeckt, ohne Neuladen; Screenreader-Text steht bereit, sichtbar ist der Betrag nicht mehr.
  await toggle(page).click();
  await expect(root(page)).toHaveAttribute('data-privacy');
  await expect(toggle(page)).toHaveAttribute('aria-pressed', 'true');
  await expect(row.getByText('25,00 €').first()).toBeHidden();
  await expect(row.getByText('verdeckt').first()).toBeAttached();
  await expectAccessible(page);

  // Der erste Aufruf kommt schon verdeckt: das HTML der Antwort trägt das Attribut (kein Layoutsprung).
  const html = await (await page.request.get('/de/bestand')).text();
  expect(html).toMatch(/<html[^>]*data-privacy/);
  await page.goto('/de');
  await expect(root(page)).toHaveAttribute('data-privacy');
  await expect(toggle(page)).toHaveAttribute('aria-pressed', 'true');
  // Kachel Verkäufe: Gewinn und Erlös verdeckt.
  const sales = page.getByRole('article').filter({ hasText: 'Verkauf' });
  await expect(sales.getByText('15,00 €').first()).toBeHidden();
  await expect(sales.getByText('40,00 €').first()).toBeHidden();
  await expectAccessible(page);

  // Das geöffnete Eingabefeld zeigt den Kaufpreis weiter.
  await page.goto('/de/bestand/produkte');
  await row.getByRole('button', { name: /bearbeiten/ }).click();
  await expect(page.getByRole('dialog').getByLabel('Kaufpreis je Stück')).toHaveValue(/^25/);
  await page.keyboard.press('Escape');

  // Aus: wieder sichtbar, auch nach dem Neuladen.
  await toggle(page).click();
  await expect(root(page)).not.toHaveAttribute('data-privacy');
  await expect(row.getByText('25,00 €').first()).toBeVisible();
  await page.reload();
  await expect(root(page)).not.toHaveAttribute('data-privacy');
  expect(errors).toEqual([]);
});

test('the chart drops the cost line, its legend entry and the split in the table', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page);
  await page.goto('/de/bestand');
  const legend = page.getByRole('main').getByRole('listitem').filter({ hasText: /^Einstand$/ });
  await expect(legend).toBeVisible();
  await toggle(page).click();
  await expect(legend).toHaveCount(0);
  await page.getByText('Als Tabelle').click();
  await expect(page.getByRole('region', { name: 'Als Tabelle' }).getByRole('columnheader', { name: 'Einstand' })).toHaveCount(0);
  await toggle(page).click();
  await expect(legend).toBeVisible();
});
