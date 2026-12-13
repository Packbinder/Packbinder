import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { openAccountDeletion, ADMIN_EMAIL, consoleErrors, expectAccessible, password, saveAccountLanguage, sessionStorageText, signIn } from './helpers';

// M5c1 (Plan M5, C1): Konto, Export, Wiederherstellen und Konto löschen. Das Konto ist seit dem Setup wiederhergestellt.

test('export: JSON and CSV download only the own data', async ({ page }) => {
  await signIn(page);
  await page.goto('/de/einstellungen/daten');
  const [json] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Alles exportieren (JSON)' }).click()]);
  expect(json.suggestedFilename()).toMatch(/^packbinder-export-\d{4}-\d{2}-\d{2}\.json$/);
  const doc = JSON.parse(readFileSync(await json.path(), 'utf8')) as { format: string; snapshots: unknown[] };
  expect(doc.format).toBe('packbinder-export');
  // Die Tagesstände aus dem Setup-Export sind wieder darin (der Bestand selbst ist nach collection.spec leer).
  expect(doc.snapshots.length).toBeGreaterThan(20);
  const [csv] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Bestand als CSV' }).click()]);
  expect(csv.suggestedFilename()).toMatch(/^packbinder-collection-\d{4}-\d{2}-\d{2}\.csv$/);
  expect(readFileSync(await csv.path(), 'utf8').charCodeAt(0)).toBe(0xfeff);
  // Ohne Sitzung kein Export.
  await page.context().clearCookies();
  const res = await page.request.get('/api/export');
  expect(res.status()).toBe(401);
  expect(await res.json()).toEqual({ ok: false, code: 'UNAUTHORIZED' });
});

// Review Focus 3: eine 30-MB-Datei und eine Nicht-JSON-Datei werden sofort abgewiesen.
test('restore: too large, not JSON, already restored; each with its message and nothing changed', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 360, height: 740 });
  await signIn(page);
  await page.goto('/de/einstellungen/daten');
  const uploads: string[] = [];
  page.on('request', req => { if (req.url().endsWith('/api/restore')) uploads.push(req.method()); });
  const file = page.getByLabel('Wiederherstellen');
  const submit = page.getByRole('button', { name: 'Wiederherstellen', exact: true });
  await expect(page.getByText('Höchstens 20 MB.')).toBeVisible();

  await file.setInputFiles({ name: 'gross.json', mimeType: 'application/json', buffer: Buffer.alloc(30 * 1024 * 1024, 32) });
  await submit.click();
  await expect(page.locator('form [role="alert"]')).toHaveText('Die Datei ist zu groß.');
  await expect(page.locator('form [role="alert"]')).toBeFocused();
  expect(uploads).toEqual([]);

  await file.setInputFiles({ name: 'notizen.txt', mimeType: 'text/plain', buffer: Buffer.from('keine JSON-Datei') });
  await expect(page.locator('form [role="alert"]')).toHaveCount(0);
  await submit.click();
  await expect(page.locator('form [role="alert"]')).toHaveText('Diese Datei ist kein gültiger Packbinder-Export.');
  await expectAccessible(page);

  await file.setInputFiles(join(process.env.E2E_DATA_DIR!, 'export.json'));
  await submit.click();
  await expect(page.locator('form [role="alert"]')).toHaveText('In dieses Konto wurde schon einmal wiederhergestellt.');
  expect(uploads).toEqual(['POST', 'POST']);
  // 400 und 409 sind hier die erwarteten Antworten; Chromium meldet sie als Ladefehler. Sonst nichts.
  expect(errors.filter(e => !/^Failed to load resource: the server responded with a status of (400|409)\b/.test(e))).toEqual([]);
});

// Reihenfolge des Upload-Vertrags: Herkunft vor Kontokennung; der falsche Typ ist im Vitest geprüft (route.test.ts).
test('restore from a foreign origin or without the page scope is refused by the server', async ({ page }) => {
  await signIn(page);
  const foreign = await page.request.post('/api/restore', { headers: { origin: 'https://evil.example', 'content-type': 'application/json' }, data: '{}' });
  expect(foreign.status()).toBe(403);
  expect(await foreign.json()).toEqual({ ok: false, code: 'FORBIDDEN_ORIGIN' });
  const origin = new URL(page.url()).origin;
  const unscoped = await page.request.post('/api/restore', { headers: { origin, 'content-type': 'application/json' }, data: '{}' });
  expect(unscoped.status()).toBe(409);
  expect(await unscoped.json()).toEqual({ ok: false, code: 'ACCOUNT_CHANGED' });
});

test('change password: wrong current password, too short, then changed and changed back', async ({ page }) => {
  await signIn(page);
  await page.goto('/de/einstellungen/konto');
  const current = page.getByLabel('Aktuelles Passwort');
  const next = page.getByLabel('Neues Passwort');
  const submit = page.getByRole('button', { name: 'Passwort ändern' });
  await current.fill('falsches-passwort-123');
  await next.fill(`${password()}-neu`);
  await submit.click();
  await expect(page.getByText('Das Passwort stimmt nicht.')).toBeVisible();
  await expect(current).toBeFocused();
  await current.fill(password());
  await next.fill('kurz');
  await submit.click();
  await expect(page.getByText('Das Passwort ist zu kurz (mindestens 12 Zeichen).')).toBeVisible();
  await expect(next).toBeFocused();
  await expectAccessible(page);
  // Ein Passwortfeld landet nie im Formularspeicher, auch nicht beim Sprachwechsel über das Konto.
  await saveAccountLanguage(page, 'en');
  expect(await sessionStorageText(page)).not.toContain(password());
  await expect(page.getByLabel('Current password')).toHaveValue('');
  await page.getByLabel('Current password').fill(password());
  await page.getByLabel('New password').fill(`${password()}-neu`);
  await page.getByRole('button', { name: 'Change password' }).click();
  await expect(page.locator('form [role="status"]')).toHaveText('Password changed. Other devices are signed out.');
  await expect(page.getByLabel('Current password')).toHaveValue('');
  // Zurück, damit die übrigen Abläufe sich weiter anmelden können.
  await page.getByLabel('Current password').fill(`${password()}-neu`);
  await page.getByLabel('New password').fill(password());
  await page.getByRole('button', { name: 'Change password' }).click();
  await expect(page.locator('form [role="status"]')).toHaveText('Password changed. Other devices are signed out.');
  await saveAccountLanguage(page, 'de');
  await page.context().clearCookies();
  await signIn(page);
});

test('delete account: only with the typed word and the password; the last admin stays; the word survives language switch and expiry', async ({ page }) => {
  const errors = consoleErrors(page);
  await signIn(page);
  await page.goto('/de/einstellungen/konto');
  await page.getByText('Konto löschen', { exact: true }).click();
  const confirm = page.getByLabel('Zum Bestätigen „LÖSCHEN“ eintippen');
  const submit = page.getByRole('button', { name: 'Konto endgültig löschen' });
  await confirm.fill('loeschen');
  await submit.click();
  await expect(page.getByText('Das Bestätigungswort stimmt nicht.')).toBeVisible();
  await expect(confirm).toBeFocused();
  await confirm.fill('LÖSCHEN');
  // Sprachwechsel über das Konto mitten im Formular: das getippte Wort bleibt.
  await saveAccountLanguage(page, 'en');
  await openAccountDeletion(page);
  await expect(page.getByLabel('Type “DELETE” to confirm')).toHaveValue('LÖSCHEN');
  await saveAccountLanguage(page, 'de');
  // Sitzung abgelaufen: Anmeldung mit Rücksprung, danach steht das Wort wieder im Feld.
  await page.context().clearCookies();
  await openAccountDeletion(page);
  await page.getByLabel('Zum Bestätigen „LÖSCHEN“ eintippen').fill('LÖSCHEN');
  await page.getByRole('button', { name: 'Konto endgültig löschen' }).click();
  await expect(page).toHaveURL(/\/de\/anmelden\?next=%2Fde%2Feinstellungen%2Fkonto&expired=1$/);
  await page.getByLabel('E-Mail').fill(ADMIN_EMAIL);
  await page.getByLabel('Passwort', { exact: true }).fill(password());
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await expect(page).toHaveURL(/\/de\/einstellungen\/konto$/);
  await page.locator('details').filter({ has: page.locator('#confirm-delete') }).locator('summary').click();
  await expect(confirm).toHaveValue('LÖSCHEN');
  // Ohne das richtige Passwort bleibt das Konto (Security-Check TCG-5); das Passwort wird nie als Entwurf gehalten.
  const deletePassword = page.getByLabel('Passwort zur Bestätigung');
  await expect(deletePassword).toHaveValue('');
  await deletePassword.fill('falsches-passwort');
  await submit.click();
  await expect(page.getByText('Das Passwort stimmt nicht.')).toBeVisible();
  // Das einzige Admin-Konto bleibt (Regel „letzter Admin“).
  await deletePassword.fill(password());
  await submit.click();
  await expect(page.locator('form [role="alert"]')).toHaveText('Die Instanz braucht mindestens einen Admin.');
  await expectAccessible(page);
  await page.goto('/de');
  await expect(page.getByRole('heading', { name: 'Übersicht' })).toBeVisible();
  expect(errors).toEqual([]);
});

// Nachbesserung PR #39 (Codex, medium): Ein Ordnerentwurf im zweiten Tab eines gelöschten Kontos erscheint nie im
// nächsten Konto. sessionStorage gehört dem Tab; die Kontokennung aus #38 bindet den Entwurf an sein Konto.
test('delete account in one tab: the draft in the other tab never reaches the next account', async ({ context }) => {
  const first = await context.newPage();
  const second = await context.newPage();
  await signIn(first, 'neu@example.test');
  // Ordner stehen nach der neuen Richtung erst bei vorhandenem Bestand da.
  await first.goto('/de/hinzufuegen?game=demo-game&set=sample&number=1');
  await expect(first.getByRole('region', { name: 'Vorschau' })).toContainText('Probekarte 1');
  await first.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(first.getByRole('status').filter({ hasText: 'gespeichert' })).toBeVisible();
  await second.goto('/de/bestand');
  await second.getByLabel('Neuer Ordner').fill('Entwurf des gelöschten Kontos');
  await first.goto('/de/einstellungen/konto');
  await first.evaluate(() => localStorage.setItem('packbinder:last:probe', 'x'));
  await openAccountDeletion(first);
  await first.getByLabel('Zum Bestätigen „LÖSCHEN“ eintippen').fill('LÖSCHEN');
  await first.getByLabel('Passwort zur Bestätigung').fill(password());
  await first.getByRole('button', { name: 'Konto endgültig löschen' }).click();
  await expect(first).toHaveURL(/\/de\/anmelden\?deleted=1$/);
  // #94: Konto löschen verwirft die letzten Werte des Kontos in diesem Browser.
  expect(await first.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('packbinder:last:')))).toEqual([]);
  await expect(first.getByText('Dein Konto und alle deine Daten sind gelöscht.')).toBeVisible();
  // Im zweiten Tab endet die Sitzung beim Speichern: der Entwurf wird gehalten, dann meldet sich der Admin an.
  await second.getByRole('button', { name: 'Anlegen' }).click();
  await expect(second).toHaveURL(/\/de\/anmelden\?next=%2Fde%2Fbestand&expired=1$/);
  await second.getByLabel('E-Mail').fill(ADMIN_EMAIL);
  await second.getByLabel('Passwort', { exact: true }).fill(password());
  await second.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await expect(second).toHaveURL(/\/de\/bestand$/);
  await expect(second.getByLabel('Neuer Ordner')).toHaveValue('');
  expect(await sessionStorageText(second)).not.toContain('Entwurf des gelöschten Kontos');
  // Das gelöschte Konto meldet sich nicht mehr an.
  await first.getByLabel('E-Mail').fill('neu@example.test');
  await first.getByLabel('Passwort', { exact: true }).fill(password());
  await first.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await expect(first.locator('form [role="alert"]')).toHaveText('E-Mail oder Passwort stimmt nicht.');
});
