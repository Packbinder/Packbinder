// Gemeinsamer Weg der Aufnahme-Skripte (`scripts/site-screens.ts`, `scripts/design-capture.ts`): gebauter Standalone-Server auf
// frischen E2E-Testdaten, erstes Konto mit Einrichtungscode wie `e2e/first-run.setup.ts`, Einrichtung mit Standards, Testbestand
// über das Wiederherstellen. Nur synthetische Daten; Passwort je Lauf neu und nie ausgegeben.
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, type BrowserContext, type Page } from '@playwright/test';

export const DEMO_EMAIL = 'demo@example.test';

export type E2EInstance = { base: string; password: string; dataDir: string; stop: () => Promise<void> };

async function freePort(): Promise<number> {
  const socket = createServer();
  await new Promise<void>(resolve => socket.listen(0, '127.0.0.1', () => resolve()));
  const port = (socket.address() as { port: number }).port;
  await new Promise<void>(resolve => socket.close(() => resolve()));
  return port;
}

/** Startet `scripts/e2e-server.mjs` (nach `pnpm build`) auf einem freien Port und wartet auf `/api/health`. */
export async function startE2EInstance(): Promise<E2EInstance> {
  const temp = await mkdtemp(join(tmpdir(), 'packbinder-capture-'));
  const port = await freePort();
  const base = 'http://localhost:' + port;
  const password = randomBytes(24).toString('base64url');
  const dataDir = join(temp, 'seed');
  const server: ChildProcess = spawn(process.execPath, ['scripts/e2e-server.mjs'], {
    env: { ...process.env, E2E_PORT: String(port), E2E_DATA_DIR: dataDir, TEST_PASSWORD: password },
    // Ausgabe bleibt privat: kein Umgebungsdump, keine synthetischen Zugangsdaten im Transcript.
    stdio: ['ignore', 'ignore', 'ignore'],
  });
  const stop = async () => {
    if (server.exitCode === null) {
      server.kill('SIGTERM');
      await new Promise<void>(resolve => server.once('exit', () => resolve()));
    }
    await rm(temp, { recursive: true, force: true });
  };
  try {
    for (let i = 0; ; i++) {
      if (server.exitCode !== null) throw new Error('E2E-Server beendet; zuerst `pnpm build`?');
      if (await fetch(base + '/api/health').then(r => r.ok, () => false)) break;
      if (i > 480) throw new Error('E2E-Server antwortet nicht');
      await new Promise(r => setTimeout(r, 250));
    }
  } catch (error) {
    await stop();
    throw error;
  }
  return { base, password, dataDir, stop };
}

/** Bricht jede Anfrage an fremde Hosts und an Katalogbilder ab: keine externen Abrufe, Bilder bleiben Platzhalter. */
export async function blockExternal(context: BrowserContext, base: string) {
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    return url.origin !== base || url.pathname.startsWith('/api/images/') ? route.abort() : route.continue();
  });
}

/**
 * Erstes Konto (wird Admin) mit dem Einrichtungscode aus `DATA_DIR/setup-code`, Einrichtung mit Standards, danach der synthetische
 * Export über „Wiederherstellen“. Endet erst, wenn der Testbestand da ist (Gesamtwert und Preisverlauf am Posten).
 */
export async function setUpDemoAccount(page: Page, instance: E2EInstance) {
  const { base, password, dataDir } = instance;
  await page.goto(base + '/de/anmelden');
  await expect(page).toHaveURL(/\/de\/registrieren$/);
  await page.getByLabel('Name', { exact: true }).fill('Demo');
  await page.getByLabel('E-Mail').fill(DEMO_EMAIL);
  await page.getByLabel('Passwort', { exact: true }).fill(password);
  await page.getByRole('combobox', { name: 'Land', exact: true }).selectOption('DE');
  await page.getByRole('combobox', { name: 'Sprache', exact: true }).selectOption('de');
  await page.getByLabel('Einrichtungscode').fill((await readFile(join(dataDir, 'instance', 'setup-code'), 'utf8')).trim());
  await page.getByRole('button', { name: 'Konto anlegen', exact: true }).click();
  await expect(page).toHaveURL(/\/de\/einrichtung$/);
  for (let step = 0; step < 4; step++) await page.getByRole('button', { name: 'Weiter', exact: true }).click();
  await page.getByRole('button', { name: 'Mit Standards fortfahren' }).click();
  await expect(page).toHaveURL(/\/de$/);
  await page.goto(base + '/de/einstellungen/daten');
  await page.getByLabel('Wiederherstellen', { exact: true }).setInputFiles(join(dataDir, 'export.json'));
  await page.getByRole('button', { name: 'Wiederherstellen', exact: true }).click();
  await expect(page.locator('form [role="status"]')).toContainText('Wiederhergestellt');
  // Testbestand prüfen: Gesamtwert auf der Übersicht; der E2E-Start setzt den Besitzbeginn kurz nach dem Wiederherstellen,
  // erst dann zeigt ein Posten seinen Verlauf (wie `e2e/first-run.setup.ts`).
  await page.goto(base + '/de');
  await expect(page.getByRole('heading', { name: 'Gesamtwert', exact: true }), 'Testbestand fehlt: kein Gesamtwert').toBeVisible();
  await expect(async () => {
    await page.goto(base + '/de/bestand/karten');
    expect(await page.getByText('Verlauf', { exact: true }).count(), 'Testbestand ohne Verlauf').toBeGreaterThan(0);
  }).toPass({ timeout: 20_000 });
}

/** Anmeldung eines weiteren Testkontos aus `src/core/e2e-seed.ts` (Passwort = TEST_PASSWORD der Instanz). */
export async function signInAs(page: Page, instance: E2EInstance, email: string) {
  // Die Testkonten entstehen kurz nach dem ersten Konto; bis dahin schlägt die Anmeldung fehl.
  await expect(async () => {
    await page.goto(instance.base + '/de/anmelden');
    await page.getByLabel('E-Mail').fill(email);
    await page.getByLabel('Passwort', { exact: true }).fill(instance.password);
    await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
    await expect(page).toHaveURL(/\/de$/, { timeout: 5_000 });
  }, `Anmeldung ${email}`).toPass({ timeout: 30_000 });
}
