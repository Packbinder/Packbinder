import { expect, test } from '@playwright/test';
import { ADMIN_EMAIL, consoleErrors, expectAccessible, signIn } from './helpers';

// M5c2 (Plan M5, C2): Verwaltung, seit dem Entscheid Oliver 23.10.2026 ein Tab der Einstellungen mit Unter-Tabs. Läuft nach
// entry.spec.ts (alphabetisch) und stellt jede Änderung am Ende zurück (Registrierung zu, keine Rechtstexte).

test('a user has no administration: no tab in settings, every address is 404', async ({ page }) => {
  await signIn(page, 'neu@example.test');
  await page.goto('/de/einstellungen');
  await expect(page).toHaveURL(/\/de\/einstellungen\/konto$/);
  const tabs = page.getByRole('navigation', { name: 'Bereiche der Einstellungen' });
  await expect(tabs.getByRole('link')).toHaveText(['Konto', 'Aussehen', 'Daten', 'Addons']);
  for (const path of ['/de/einstellungen/verwaltung', '/de/einstellungen/verwaltung/konten', '/de/einstellungen/verwaltung/prueflisten', '/en/settings/admin/themes', '/en/settings/admin/log']) {
    const response = await page.goto(path);
    expect(response?.status(), path).toBe(404);
    await expect(page.getByRole('navigation', { name: /Bereiche der Verwaltung|Administration sections/ })).toHaveCount(0);
  }
});

// Katalog-Paket (Plan M6 R1.5): Version und Herkunft ohne Schalter; im E2E-Lauf ist der Download aus (CATALOG_URL=off).
test('catalog package: the admin sees version, origin and the switched off download', async ({ page }) => {
  await signIn(page);
  await page.goto('/de/einstellungen/verwaltung');
  const section = page.getByRole('region', { name: 'Katalog-Paket' });
  await expect(section.getByText(/^Version \d{8}\.\d+, mitgeliefert im Image$/)).toBeVisible();
  await expect(section.getByText('Der Download ist ausgeschaltet (CATALOG_URL=off).')).toBeVisible();
  await expect(section.getByRole('switch')).toHaveCount(0);
});

// Preisdaten (Spec Preise §4.6): der Admin sieht je Spiel mit Preisdatei Größe und Löschknopf; abgebrochen wird nichts gelöscht.
test('price data: the admin sees the delete button with the size, a user does not', async ({ page, browser }) => {
  await signIn(page);
  await page.goto('/de/einstellungen/verwaltung');
  const remove = page.getByRole('button', { name: /^Preisdaten dieses Spiels löschen \(.+\)$/ });
  await expect(remove).toHaveCount(1);
  await expect(page.getByText(/^Preisdatei, [\d,]+ (kB|MB)$/)).toBeVisible();
  await remove.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText(/dem ganzen Preisverlauf dieses Spiels/)).toBeVisible();
  await expect(dialog.getByText(/können nicht wiederhergestellt werden/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Weiter zur letzten Bestätigung' }).click();
  await expect(dialog.getByText(/endgültig verloren/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Abbrechen' }).click();
  await expect(remove).toHaveCount(1);
  await remove.click();
  await expect(dialog.getByRole('button', { name: 'Weiter zur letzten Bestätigung' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Abbrechen' }).click();
  const other = await browser.newPage();
  await signIn(other, 'neu@example.test');
  for (const path of ['/de/einstellungen', '/de/einstellungen/daten']) {
    await other.goto(path);
    await expect(other.getByRole('button', { name: /Preisdaten/ })).toHaveCount(0);
  }
  expect((await other.goto('/de/einstellungen/verwaltung'))?.status()).toBe(404);
  await other.close();
});

// Preisumfang (Spec Preise §2): aufwärts ohne Rückfrage, abwärts mit Größe und der Wahl, nur zu wechseln. Am Ende wieder Hobby.
test('price scope: upward without a question, downward asks with the size; the outlier threshold checks its range', async ({ page }) => {
  await signIn(page);
  await page.goto('/de/einstellungen/verwaltung');
  const pick = (name: RegExp) => page.locator('label', { has: page.getByRole('radio', { name }) }).click();
  const apply = page.getByRole('button', { name: 'Preisumfang übernehmen' });
  await expect(page.getByRole('radio', { name: /^Hobby/ })).toBeChecked();
  await expect(apply).toBeDisabled();
  await pick(/^Pro/); await apply.click();
  await expect(page.getByText('Aktuell: Pro.')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await pick(/^Hobby/); await apply.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Auf Hobby wechseln?' })).toBeVisible();
  await expect(dialog.getByText(/^Außerhalb des neuen Umfangs liegen etwa [\d,]+ (kB|MB) Preisdaten\./)).toBeVisible();
  // Die Rückfrage lädt die Seitendaten neu; axe erst, wenn das abgeschlossen ist.
  await page.waitForLoadState('networkidle'); await expect(page).toHaveTitle(/\S/);
  await expectAccessible(page);
  await dialog.getByRole('button', { name: 'Nur wechseln' }).click();
  await expect(page.getByText('Aktuell: Hobby.')).toBeVisible();
  const threshold = page.getByLabel('Schwelle für ungewöhnliche Preissprünge');
  await threshold.fill('6'); await threshold.press('Enter');
  await expect(page.getByText('Bitte eine Zahl von 0,2 bis 5,0 eingeben.')).toBeVisible();
  await threshold.fill('0,5'); await threshold.press('Enter');
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
});

// Jeder Unter-Tab hat eine Adresse und seine Abschnitte; je Unter-Tab ein Ablauf mit axe (in einer Schleife sprengte der
// Ablauf auf dem CI-Runner 30 Sekunden). Die Logik ist dieselbe wie auf der früheren einen Seite.
for (const [tab, path, headings] of [
  ['Instanz', /\/de\/einstellungen\/verwaltung$/, ['Spiele', 'Bilder', 'Währungen', 'Preisdaten', 'Registrierung und Bestätigen', 'Impressum und Datenschutz']],
  ['Konten', /\/de\/einstellungen\/verwaltung\/konten$/, ['Konten']],
  ['Prüflisten', /\/de\/einstellungen\/verwaltung\/prueflisten$/, ['Noch nicht eingeordnet', 'Bestätigt']],
  ['Themes', /\/de\/einstellungen\/verwaltung\/themes$/, ['Themes']],
  ['Protokoll und Mail', /\/de\/einstellungen\/verwaltung\/protokoll$/, ['Mail-Zugang', 'Job-Protokoll']],
] as const) {
  test(`admin at 360 px: the ${tab} section has its address, its parts and passes axe`, async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await signIn(page);
    await page.goto('/de/einstellungen/verwaltung');
    const sub = page.getByRole('navigation', { name: 'Bereiche der Verwaltung' });
    await sub.getByRole('link', { name: tab }).click();
    await expect(page).toHaveURL(path);
    await expect(sub.getByRole('link', { name: tab })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('navigation', { name: 'Bereiche der Einstellungen' }).getByRole('link', { name: 'Verwaltung' })).toHaveAttribute('aria-current', 'page');
    for (const name of headings) await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
    await expectAccessible(page);
  });
}

test('admin at 360 px: sections, registration switch, mail test, legal texts as plain text on public pages', async ({ page, browser }) => {
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 360, height: 740 });
  await signIn(page);
  await page.goto('/de/einstellungen');
  await page.getByRole('navigation', { name: 'Bereiche der Einstellungen' }).getByRole('link', { name: 'Verwaltung' }).click();
  await expect(page).toHaveURL(/\/de\/einstellungen\/verwaltung$/);
  const sub = page.getByRole('navigation', { name: 'Bereiche der Verwaltung' });
  await expect(sub.getByRole('link')).toHaveText(['Instanz', 'Konten', 'Prüflisten', 'Ideen', 'Themes', 'Bausteine', 'Protokoll und Mail']);
  await sub.getByRole('link', { name: 'Konten' }).click();
  await expect(page.getByRole('list', { name: 'Konten' }).getByText(ADMIN_EMAIL)).toBeVisible();
  await sub.getByRole('link', { name: 'Instanz' }).click();

  // Registrierung öffnen: das Formular erscheint für Gäste; danach wieder zu.
  const registration = page.getByRole('switch', { name: 'Registrierung offen' });
  await expect(registration).toHaveAttribute('aria-checked', 'false');
  await registration.click();
  await expect(registration).toHaveAttribute('aria-checked', 'true');
  const guestContext = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  const guest = await guestContext.newPage();
  await guest.goto('/de/registrieren');
  await expect(guest.getByLabel('E-Mail')).toBeVisible();
  await registration.click();
  await expect(registration).toHaveAttribute('aria-checked', 'false');
  await guest.reload();
  await expect(guest.getByRole('heading', { name: 'Registrierung geschlossen' })).toBeVisible();

  // Mail: nur der Mailweg (Spec SMTP §2.3), nie der Schlüssel; die Testmail geht an das eigene Konto (E2E nimmt sie an, ohne zu versenden).
  await sub.getByRole('link', { name: 'Protokoll und Mail' }).click();
  await expect(page.getByText('Mailweg:')).toBeVisible();
  await expect(page.getByText('Resend', { exact: true })).toBeVisible();
  await expect(page.locator('body')).not.toContainText(/re_[a-z0-9]{6,}/i);
  await page.getByRole('button', { name: 'Testmail senden' }).click();
  await expect(page.getByText(`Testmail an ${ADMIN_EMAIL} verschickt.`)).toBeVisible();

  // Impressum mit Zeilenumbruch und HTML-Zeichen: öffentlich als Text, der Link erscheint auf der Anmeldeseite.
  await sub.getByRole('link', { name: 'Instanz' }).click();
  await page.getByLabel('Impressum (Deutsch)').fill('Beispiel GmbH\nMusterweg 1\n<b>kein HTML</b>');
  await page.getByLabel('Impressum (Englisch)').fill('Example Ltd\nSample Road 1');
  await page.getByRole('button', { name: 'Speichern' }).last().click();
  await expect(page.getByText('Gespeichert.')).toBeVisible();
  await guest.goto('/de/anmelden');
  await guest.getByRole('navigation', { name: 'Rechtliches' }).getByRole('link', { name: 'Impressum' }).click();
  await expect(guest).toHaveURL(/\/de\/impressum$/);
  await expect(guest.getByRole('heading', { name: 'Impressum' })).toBeVisible();
  const text = guest.getByText('Beispiel GmbH');
  expect(await text.innerText()).toBe('Beispiel GmbH\nMusterweg 1\n<b>kein HTML</b>');
  await expect(guest.locator('main b')).toHaveCount(0);
  await expectAccessible(guest);
  await guest.goto('/en/imprint');
  expect(await guest.getByText('Example Ltd').innerText()).toBe('Example Ltd\nSample Road 1');
  await guest.goto('/de/datenschutz');
  await expect(guest.getByText('Für diese Instanz ist noch kein Text hinterlegt.')).toBeVisible();

  // Zurückstellen: keine Rechtstexte.
  await page.getByLabel('Impressum (Deutsch)').fill('');
  await page.getByLabel('Impressum (Englisch)').fill('');
  await page.getByRole('button', { name: 'Speichern' }).last().click();
  await expect(page.getByText('Gespeichert.')).toBeVisible();
  await guest.goto('/de/anmelden');
  await expect(guest.getByRole('navigation', { name: 'Rechtliches' })).toHaveCount(0);
  await guestContext.close();
  expect(errors).toEqual([]);
});

test('admin at 1280 px in English: the log tab is accessible with the job log as a table', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page);
  await page.goto('/en/settings/admin/log');
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Administration sections' }).getByRole('link', { name: 'Log and mail' })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('heading', { name: 'Job log' })).toBeVisible();
  await expectAccessible(page);
});
