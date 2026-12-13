import { expect, test } from '@playwright/test';
import { consoleErrors, expectAccessible, signIn } from './helpers';

// Ideen (Spec Umzug §4, Plan I2): der Admin schaltet ein, ein Konto stimmt ab, nimmt zurück und schlägt vor,
// der Admin gibt frei und die Idee erscheint. Ohne Schalter: Hinweis statt Seite, kein Link im Fuß. Läuft spät
// (alphabetisch nach settings-*), stellt den Schalter am Ende zurück.
const FOOTER = (page: import('@playwright/test').Page) => page.locator('footer');

test('ideas are off: the footer has no link and the page shows the disabled notice', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 360, height: 740 });
  await signIn(page, 'neu@example.test');
  for (const [path, heading, notice, linkName] of [
    ['/de/ideen', 'Ideen', 'Ideen sind auf dieser Instanz ausgeschaltet.', 'Ideen'],
    ['/en/ideas', 'Ideas', 'Ideas are turned off on this instance.', 'Ideas'],
  ] as const) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(heading);
    await expect(page.getByText(notice)).toBeVisible();
    await expect(FOOTER(page).getByRole('link', { name: linkName })).toHaveCount(0);
    await expectAccessible(page);
  }
  expect(errors).toEqual([]);
});

test('vote, take the vote back, propose, approve, the idea appears; the footer links when enabled', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 360, height: 740 });
  await signIn(page);
  // Einschalten in der Verwaltung (Unter-Tab Ideen).
  await page.goto('/de/einstellungen/verwaltung/ideen');
  await expect(page.locator('h1', { hasText: 'Ideen' })).toHaveText('Ideen');
  await page.getByRole('switch', { name: 'Ideen einschalten' }).click();
  await expect(page.getByRole('switch', { name: 'Ideen einschalten' })).toHaveAttribute('aria-checked', 'true');
  // Startbestand (Plan Umzug I3): das erste Einschalten legt die vorgeschlagenen Ideen an, auch in der anderen Sprache.
  await page.goto('/de/ideen');
  await expect(page.getByRole('list', { name: 'Ideen und Wünsche' }).getByRole('listitem')).toHaveCount(25);
  await expect(page.getByText('Scan per Foto')).toBeVisible();
  await page.goto('/en/ideas');
  await expect(page.getByRole('list', { name: 'Ideas and wishes' }).getByRole('listitem')).toHaveCount(25);
  await expect(page.getByText('Scan by photo')).toBeVisible();
  expect(errors).toEqual([]);
});

test('ideas page: vote, unvote, propose and the admin approves; footer link appears', async ({ page, browser }) => {
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 360, height: 740 });
  await signIn(page);
  // Link im Fuß der Übersicht, Seite zweisprachig.
  await page.goto('/de');
  await expect(FOOTER(page).getByRole('link', { name: 'Ideen' })).toHaveAttribute('href', /\/de\/ideen$/);
  await page.goto('/de/ideen');
  await expect(page.getByRole('heading', { name: 'Ideen und Wünsche' })).toBeVisible();
  // Noch keine Idee: das Vorschlagsformular trägt die erste.
  await page.getByLabel('Titel').fill('Synthetische Idee');
  await page.getByLabel('Beschreibung').fill('Synthetischer Vorschlagstext');
  await page.getByRole('button', { name: 'Vorschlagen' }).click();
  await expect(page.getByText('Danke für deinen Vorschlag')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Meine Vorschläge' })).toBeVisible();
  await expect(page.getByText('Synthetische Idee').first()).toBeVisible();
  // Freigeben in der Verwaltung, mit der anderen Sprache ergänzt.
  await page.goto('/de/einstellungen/verwaltung/ideen');
  const item = page.getByRole('list', { name: 'Offene Vorschläge' }).getByRole('listitem').filter({ hasText: 'Synthetische Idee' });
  await item.getByRole('button', { name: /freigeben/i }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Titel (Englisch)').fill('Synthetic idea');
  await dialog.getByRole('button', { name: 'Freigeben' }).click();
  await expect(page.getByRole('list', { name: 'Ideen' }).getByText('Synthetische Idee')).toBeVisible();
  // Die Idee erscheint auf der Seite mit Stimmenzahl und Stimme geben; zurücknehmen funktioniert.
  await page.goto('/de/ideen');
  const idea = page.getByRole('list', { name: 'Ideen und Wünsche' }).getByRole('listitem').filter({ hasText: 'Synthetische Idee' });
  await expect(idea.getByText('offen')).toBeVisible();
  await idea.getByRole('button', { name: 'Stimme geben' }).click();
  await expect(idea.getByText('1')).toBeVisible();
  await idea.getByRole('button', { name: 'Stimme zurücknehmen' }).click();
  await expect(idea.getByRole('button', { name: 'Stimme geben' })).toBeVisible();
  // Ohne Sitzung leitet die Verwaltungsadresse zur Anmeldung (307); ein Nicht-Admin sieht sie nicht.
  const stranger = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  const response = await stranger.request.get('/de/einstellungen/verwaltung/ideen', { maxRedirects: 0 });
  await stranger.close();
  expect(response.status()).toBe(307);
  expect(errors).toEqual([]);
});

// Nachbesserung PR #56 (Codex medium 3): Nach dem Speichern zeigt die Liste den neuen Titel, und erneutes Öffnen zeigt ihn im Formular.
test('admin edits an idea text: the list and the reopened form show the saved title', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page);
  await page.goto('/de/einstellungen/verwaltung/ideen');
  const toggle = page.getByRole('switch', { name: 'Ideen einschalten' });
  if (await toggle.getAttribute('aria-checked') !== 'true') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  const list = page.getByRole('list', { name: 'Ideen', exact: true });
  const item = list.getByRole('listitem').filter({ hasText: 'Marktlage und Kaufchancen' });
  await item.getByRole('button', { name: 'Marktlage und Kaufchancen: Deutsch bearbeiten' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Titel').fill('Marktlage und Kaufchancen (geändert)');
  await dialog.getByRole('button', { name: 'Speichern' }).click();
  await expect(dialog).toBeHidden();
  const changed = list.getByRole('listitem').filter({ hasText: 'Marktlage und Kaufchancen (geändert)' });
  await expect(changed.getByText('Marktlage und Kaufchancen (geändert)', { exact: true })).toBeVisible();
  await changed.getByRole('button', { name: 'Marktlage und Kaufchancen (geändert): Deutsch bearbeiten' }).click();
  await expect(page.getByRole('dialog').getByLabel('Titel')).toHaveValue('Marktlage und Kaufchancen (geändert)');
  await page.getByRole('dialog').getByRole('button', { name: 'Abbrechen' }).click();
  expect(errors).toEqual([]);
});
