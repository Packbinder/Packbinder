import { expect, test } from '@playwright/test';
import { consoleErrors, expectAccessible, signIn } from './helpers';

// Suche (Spec §8.1, Entscheid Orchestrator 23.10.2026): eigener Bestand zuerst, darunter Katalogtreffer mit „Hinzufügen“; nie
// fremde Posten oder private Produkte anderer Konten. Das Zweitkonto hat fünf Posten einer Demo-Karte (E2E-Vorbereitung),
// das private Produkt „Synthetische Box“ gehört dem Admin (Export im Setup).
const SECOND = 'zweit@example.test';

test('desktop: / focuses the field, Enter searches; own hits first; a card from the catalog opens add with set and number', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page, SECOND);
  await page.keyboard.press('/');
  const field = page.getByRole('search', { name: 'Bestand und Katalog durchsuchen' }).filter({ visible: true }).first().getByRole('searchbox');
  await expect(field).toBeFocused();
  await field.fill('demo-set');
  await field.press('Enter');
  await expect(page).toHaveURL(/\/de\/suche\?q=demo-set$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Suche');
  await expect(page.getByRole('list', { name: 'In deinem Bestand' }).getByRole('listitem')).toHaveCount(5);
  await expectAccessible(page);

  // Der Katalog sucht im englischen Namen; die englische Seite zeigt ihn auch im eigenen Bestand.
  await page.goto('/en/search?q=demo-set');
  const own = page.getByRole('list', { name: 'In your collection' });
  const name = (await own.getByRole('listitem').first().locator('.font-normal').first().innerText()).trim();
  await page.goto(`/en/search?q=${encodeURIComponent(name)}`);
  await expect(own.getByRole('listitem').first()).toContainText(name);
  const add = page.getByRole('link', { name: `Add ${name}` }).first();
  await expect(add).toBeVisible();
  await add.click();
  await expect(page).toHaveURL(/\/en\/add\?game=demo-game&set=[^&]+&number=[^&]+$/);
  await expect(page.getByLabel('Number')).not.toHaveValue('');
  expect(errors).toEqual([]);
});

test('phone: the magnifier opens a field, Esc closes it; a sealed catalog hit opens add with the search done', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await signIn(page, SECOND);
  const open = page.getByRole('button', { name: 'Suche öffnen' });
  await open.click();
  const field = page.getByRole('searchbox', { name: 'Bestand und Katalog durchsuchen' }).filter({ visible: true });
  await expect(field).toBeFocused();
  await field.press('Escape');
  await expect(field).toHaveCount(0);
  await expect(open).toBeFocused();
  await open.click();
  await page.getByRole('searchbox', { name: 'Bestand und Katalog durchsuchen' }).filter({ visible: true }).fill('Synthetic Demo');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/de\/suche\?q=Synthetic\+Demo$/);
  const catalog = page.getByRole('list', { name: 'Katalog: Demo' });
  await expect(catalog.getByRole('listitem').filter({ hasText: 'Synthetic Demo Box' })).toBeVisible();
  await expectAccessible(page);
  await catalog.getByRole('link', { name: 'Synthetic Demo Box hinzufügen' }).click();
  await expect(page).toHaveURL(/\/de\/hinzufuegen\/produkt\?game=demo-game&q=Synthetic\+Demo\+Box$/);
  await expect(page.getByRole('button', { name: /Synthetic Demo Box/ })).toBeVisible();
});

test('no foreign hit: another account’s private product is neither in the own list nor in the catalog; English page', async ({ page }) => {
  await signIn(page, SECOND);
  await page.goto('/de/suche?q=Synthetische');
  await expect(page.getByText('Nichts in deinem Bestand.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Nichts im Katalog der eingeschalteten Spiele' })).toBeVisible();
  await expect(page.getByRole('main')).not.toContainText('Synthetische Box');
  await page.goto('/en/search?q=Synthetische');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Search');
  await expect(page.getByText('Nothing in your collection.')).toBeVisible();
  await expectAccessible(page);
});
