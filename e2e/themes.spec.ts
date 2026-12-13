import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { consoleErrors, expectAccessible, signIn } from './helpers';

// M5d (Plan M5d, Spec §4.3, §12 Punkt 10): Theme wählen, „Eigene Farben“ mit Vorschau und Kontrastwarnung, Datei herunter-
// und in einem zweiten Konto wieder hochladen, abgelehnte Dateien, Verwaltung. Läuft nach settings.spec.ts (alphabetisch)
// und stellt am Ende alles zurück (Standard `calm`, Gerät, keine eigenen Themes, alle Themes an).

const SECOND = 'zweit@example.test';
const root = (page: Page) => page.locator('html');
// Die Radios sind visuell verborgen; gewählt wird wie von Hand über ihre Beschriftung.
const pick = (page: Page, name: string | RegExp) => page.locator('label', { has: page.getByRole('radio', { name }) }).click();
const panel = (page: Page, heading: string) => page.locator('section', { has: page.getByRole('heading', { name: heading, exact: true }) }).first();
const themeDelete = (page: Page) => page.getByRole('button', { name: /^(?!Konto).+ löschen$/ });
// Erwartete Antworten (400, 413) meldet Chromium als Ladefehler; sonst nichts.
const unexpected = (errors: string[]) => errors.filter(e => !/^Failed to load resource: the server responded with a status of (400|413)\b/.test(e));

async function resetAppearance(page: Page) {
  await page.goto('/de/einstellungen/aussehen');
  for (let n = await themeDelete(page).count(); n > 0; n--) {
    await themeDelete(page).first().click();
    await page.getByRole('button', { name: 'Ja, löschen' }).click();
    await expect(page.getByRole('button', { name: 'Ja, löschen' })).toHaveCount(0);
  }
  await pick(page, /^Ruhig/);
  await pick(page, 'Wie das Gerät');
  await page.getByRole('button', { name: 'Aussehen speichern' }).click();
  await expect(panel(page, 'Aussehen').getByText('Gespeichert.', { exact: true })).toBeVisible();
}

test('choose a theme and mode, custom colours with preview and contrast warning, download and upload in a second account', async ({ page, browser }) => {
  // Ein zusammenhängender Weg über zwei Konten mit Herunter- und Hochladen und axe in zwei Zuständen; teilen hieße, den
  // Datei-Transfer zwischen Tests weiterzureichen. Auf dem CI-Runner dauerte er bis 33 s, daher die dreifache Zeit.
  test.slow();
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 360, height: 740 });
  await signIn(page, SECOND);
  await page.goto('/de/einstellungen/aussehen');
  await expect(root(page)).toHaveAttribute('data-theme', 'calm');
  await expect(root(page)).not.toHaveAttribute('data-mode', /./);

  // Theme und Modus: gilt nach dem Speichern für die ganze Seite, auch nach dem Neuladen.
  await pick(page, /^Sammelalbum/);
  await pick(page, 'Dunkel');
  await page.getByRole('button', { name: 'Aussehen speichern' }).click();
  await expect(panel(page, 'Aussehen').getByText('Gespeichert.', { exact: true })).toBeVisible();
  await expect(root(page)).toHaveAttribute('data-theme', 'album');
  await expect(root(page)).toHaveAttribute('data-mode', 'dark');
  await page.reload();
  await expect(root(page)).toHaveAttribute('data-theme', 'album');
  await expectAccessible(page);

  // Eigene Farben: Text in der Farbe des Hintergrunds unterschreitet AA, die Vorschau zeigt den geprüften Wert, gespeichert wird trotzdem.
  const preview = page.getByTestId('theme-preview');
  await page.getByLabel('Ausgangs-Theme').selectOption('calm');
  await page.locator('#color-foreground').fill('#fafbfa');
  await expect(page.getByText('Kontrast unter WCAG AA.', { exact: false })).toBeVisible();
  await expect(page.getByText(/Text auf Hintergrund \(Hell\)/)).toBeVisible();
  expect(await preview.evaluate(el => getComputedStyle(el).getPropertyValue('--foreground').trim())).toBe('#fafbfa');
  // Die umgebende Formularfläche darf die ausdrücklich gewählte Vorschau-Farbe nicht übersteuern.
  await expect(preview.locator('> p').first()).toHaveCSS('color', 'rgb(250, 251, 250)');
  await page.getByRole('button', { name: 'Eigene Farben speichern' }).click();
  await expect(page.getByText('Eigene Farben gespeichert. Du kannst sie oben wählen.')).toBeVisible();
  await page.locator('#color-foreground').fill('#14201e');
  await page.getByRole('button', { name: 'Eigene Farben speichern' }).click();
  await expect(page.getByText('Eigene Farben gespeichert. Du kannst sie oben wählen.')).toBeVisible();
  await expect(page.getByText('Kontrast unter WCAG AA.', { exact: false })).toHaveCount(0);

  // Gewählt wird das eigene Theme; die Seite bekommt nur geprüfte Variablen.
  await pick(page, /^Eigene Farben/);
  await pick(page, 'Hell');
  await page.getByRole('button', { name: 'Aussehen speichern' }).click();
  await expect(root(page)).toHaveAttribute('data-theme', 'own');
  await expect(root(page)).toHaveAttribute('data-mode', 'light');
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--foreground').trim())).toBe('#14201e');

  // Herunterladen: das geprüfte JSON des eigenen Themes.
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Eigene Farben herunterladen' }).click()]);
  expect(download.suggestedFilename()).toMatch(/^packbinder-theme-\d{4}-\d{2}-\d{2}\.json$/);
  const file = readFileSync(await download.path());
  expect(JSON.parse(file.toString('utf8'))).toMatchObject({ format: 1, id: 'custom-colors' });

  // Abgelehnt: url(), zu groß (geht gar nicht erst raus).
  const uploads: string[] = [];
  page.on('request', req => { if (req.url().endsWith('/api/themes')) uploads.push(req.method()); });
  const input = page.getByLabel('Theme-Datei hochladen');
  const evil = JSON.parse(file.toString('utf8')) as { modes: { light: Record<string, string> } };
  evil.modes.light.background = 'url(https://example.test/x)';
  await input.setInputFiles({ name: 'boese.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(evil)) });
  await page.getByRole('button', { name: 'Hochladen', exact: true }).click();
  await expect(page.locator('form [role="alert"]')).toHaveText(/Dieses Theme ist ungültig/);
  await input.setInputFiles({ name: 'gross.json', mimeType: 'application/json', buffer: Buffer.alloc(17 * 1024, 32) });
  await page.getByRole('button', { name: 'Hochladen', exact: true }).click();
  await expect(page.locator('form [role="alert"]')).toHaveText('Die Theme-Datei ist zu groß.');
  expect(uploads).toEqual(['POST']);
  await expectAccessible(page);

  // Zweites Konto (Admin) lädt die Datei hoch; es sieht nur sein eigenes Theme, das erste Konto bleibt unberührt.
  const otherContext = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  const other = await otherContext.newPage();
  await other.setViewportSize({ width: 1280, height: 800 });
  await signIn(other);
  await other.goto('/en/settings/appearance');
  await expect(other.getByText('No own themes yet.')).toBeVisible();
  await other.getByLabel('Upload a theme file').setInputFiles({ name: 'shared.json', mimeType: 'application/json', buffer: file });
  await other.getByRole('button', { name: 'Upload', exact: true }).click();
  await expect(other.getByText('Theme uploaded. You can choose it above.')).toBeVisible();
  // Der Name kommt aus der Datei (englisch auf der englischen Seite), als Text.
  await expect(other.getByRole('radio', { name: /^Custom colors/ })).toHaveCount(1);
  await expect(root(other)).toHaveAttribute('data-theme', 'calm');
  await expectAccessible(other);
  await resetAppearance(other);
  await otherContext.close();

  await page.reload();
  await expect(themeDelete(page)).toHaveCount(1);
  await resetAppearance(page);
  await expect(root(page)).toHaveAttribute('data-theme', 'calm');
  expect(unexpected(errors)).toEqual([]);
});

// Rückmeldung Oliver 23.10.2026: je Theme Vorschau und Name, „Für Konten zur Auswahl“, „Standard“; der Standard bleibt an.
test('admin: switch a theme off, set the default, lock own themes; users fall back to the default', async ({ page, browser }) => {
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page);
  await page.goto('/en/settings/admin/themes');
  await expect(page.getByRole('heading', { name: 'Themes', exact: true })).toBeVisible();
  await expect(page.getByText('Choose which themes accounts can pick under Appearance.')).toBeVisible();
  await expectAccessible(page);
  const available = (name: string) => page.getByRole('switch', { name: `${name}: Available to accounts` });
  const asDefault = (name: string) => page.getByRole('radio', { name: `${name} as default` });

  const userContext = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  const user = await userContext.newPage();
  await user.setViewportSize({ width: 360, height: 740 });
  await signIn(user, SECOND);
  await user.goto('/de/einstellungen/aussehen');
  await pick(user, /^Sammelalbum/);
  await user.getByRole('button', { name: 'Aussehen speichern' }).click();
  await expect(root(user)).toHaveAttribute('data-theme', 'album');

  // Der Standard lässt sich nicht ausschalten; album aus → das Konto sieht den Standard calm.
  await expect(available('Calm')).toBeDisabled();
  await expect(available('Calm')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByText(/default theme always stays available/)).toBeVisible();
  await available('Album').click();
  await expect(available('Album')).toHaveAttribute('aria-checked', 'false');
  await expect(asDefault('Album')).toBeDisabled();
  await user.reload();
  await expect(root(user)).toHaveAttribute('data-theme', 'calm');
  await expect(user.getByRole('radio', { name: /^Sammelalbum/ })).toHaveCount(0);

  // Eigene Themes sperren: kein Hochladen, keine eigenen Farben, ein Hinweis.
  await page.getByRole('switch', { name: 'Allow own themes of accounts' }).click();
  await expect(page.getByRole('switch', { name: 'Allow own themes of accounts' })).toHaveAttribute('aria-checked', 'false');
  await user.reload();
  await expect(user.getByText(/Eigene Themes sind auf dieser Instanz gesperrt/)).toBeVisible();
  await expect(user.getByLabel('Theme-Datei hochladen')).toHaveCount(0);
  await expect(user.getByRole('button', { name: 'Eigene Farben speichern' })).toHaveCount(0);

  // Zurückstellen: alles an, Standard erst album, dann wieder calm.
  await page.getByRole('switch', { name: 'Allow own themes of accounts' }).click();
  await expect(page.getByRole('switch', { name: 'Allow own themes of accounts' })).toHaveAttribute('aria-checked', 'true');
  await available('Album').click();
  await expect(available('Album')).toHaveAttribute('aria-checked', 'true');
  await asDefault('Album').check();
  await expect(available('Album')).toBeDisabled();
  await expect(available('Calm')).toBeEnabled();
  await user.reload();
  await expect(root(user)).toHaveAttribute('data-theme', 'album');
  await asDefault('Calm').check();
  await expect(available('Calm')).toBeDisabled();
  await page.reload();
  await expect(asDefault('Calm')).toBeChecked();
  await resetAppearance(user);
  await userContext.close();
  expect(errors).toEqual([]);
});

// Nachbesserung PR #41 (Codex, medium): Nach dem Löschen des gewählten Themes gilt der Standard, auch im Formular; eine
// Modusänderung danach gelingt.
test('deleting the chosen theme falls back to the default in the form; saving dark afterwards works', async ({ page }) => {
  const errors = consoleErrors(page);
  await signIn(page, SECOND);
  await page.goto('/de/einstellungen/aussehen');
  await page.getByRole('button', { name: 'Eigene Farben speichern' }).click();
  await expect(page.getByText('Eigene Farben gespeichert. Du kannst sie oben wählen.')).toBeVisible();
  await pick(page, /^Eigene Farben/);
  await page.getByRole('button', { name: 'Aussehen speichern' }).click();
  await expect(root(page)).toHaveAttribute('data-theme', 'own');
  await themeDelete(page).first().click();
  await page.getByRole('button', { name: 'Ja, löschen' }).click();
  await expect(themeDelete(page)).toHaveCount(0);
  await expect(root(page)).toHaveAttribute('data-theme', 'calm');
  await expect(page.getByRole('radio', { name: /^Ruhig/ })).toBeChecked();
  await expect(page.getByText('Das gewählte Theme gibt es nicht mehr. Es gilt das Standard-Theme.')).toBeVisible();
  // Die Meldung „Eigene Farben gespeichert …“ lädt zum Wählen ein; nach dem Löschen darf sie nicht stehen bleiben.
  await expect(page.getByText('Eigene Farben gespeichert. Du kannst sie oben wählen.')).toHaveCount(0);
  await pick(page, 'Dunkel');
  await page.getByRole('button', { name: 'Aussehen speichern' }).click();
  await expect(panel(page, 'Aussehen').getByText('Gespeichert.', { exact: true })).toBeVisible();
  await expect(root(page)).toHaveAttribute('data-mode', 'dark');
  await resetAppearance(page);
  expect(errors).toEqual([]);
});
