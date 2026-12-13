// Startet den gebauten Standalone-Server (nach `pnpm build`) auf frischen Daten für `pnpm test:e2e`.
// Gleiche Anordnung wie im Image: Standalone, statische Dateien, public; Migrationen aus dem Checkout.
import { cp, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

if (!existsSync(resolve('.next/standalone/server.js'))) {
  console.error('Kein Standalone-Build: zuerst `pnpm build`.');
  process.exit(1);
}
const folder = await mkdtemp(join(tmpdir(), 'packbinder-e2e-'));
const app = join(folder, 'app');
// Testdaten (A4): synthetisches Paket, Testschlüssel, Export; der Server liest das Paket und setzt Preispunkte (E2E_SEED).
// Den Export spielt das Setup-Projekt über POST /api/restore ein; es findet ihn unter E2E_DATA_DIR (playwright.config.ts).
const data = process.env.E2E_DATA_DIR ?? join(folder, 'e2e-data');
const cleanup = async () => { await rm(folder, { recursive: true, force: true }); await rm(data, { recursive: true, force: true }); };
// Ab dem Temp-Ordner räumt jeder Ausgang auf, auch ein Fehler vor dem Serverstart (Codeprüfung 02.11.2026).
try {
  await cp(resolve('.next/standalone'), app, { recursive: true, verbatimSymlinks: true });
  await cp(resolve('.next/static'), join(app, '.next/static'), { recursive: true });
  if (existsSync(resolve('public'))) await cp(resolve('public'), join(app, 'public'), { recursive: true });
  if (spawnSync('bash', ['scripts/e2e-data.sh', data], { stdio: 'inherit' }).status !== 0) throw new Error('scripts/e2e-data.sh fehlgeschlagen');
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  await cleanup();
  process.exit(1);
}
const port = process.env.E2E_PORT ?? '3210';
const env = {
  ...process.env,
  NODE_ENV: 'production', PORT: port, HOSTNAME: 'localhost', BASE_URL: `http://localhost:${port}`,
  // Datenordner der App unter E2E_DATA_DIR: Das Setup-Projekt liest dort den Einrichtungscode (Spec Erster Start §2).
  DATA_DIR: join(data, 'instance'), MIGRATIONS_DIR: resolve('drizzle'), WORKER_DIR: join(app, 'dist/worker'),
  CATALOG_UPDATE: 'false', CATALOG_URL: 'off', REGISTRATION_OPEN: 'false', SIGNUP_LIMIT_PER_HOUR: '1000',
  CATALOG_PACKAGE: 'on', CATALOG_PACKAGE_DIR: join(data, 'package'), CATALOG_PUBLIC_KEYS: join(data, 'keys'),
  PACKBINDER_TEST_MODULES: '1', E2E_SEED: '1', E2E_SEED_GAMES: 'demo-game',
  // Bild-Testserver aus `e2e/global-setup.ts` (Spec Bilder); kein echter Bildserver.
  PACKBINDER_TEST_IMAGE_URL: 'http://127.0.0.1:3219/',
  // Mail-Formulare sichtbar; mit E2E_SEED=1 nimmt ein Fake die Mails an, nichts geht nach außen.
  RESEND_API_KEY: 're_e2e_synthetic', MAIL_FROM: 'Packbinder <noreply@example.test>',
};
await mkdir(env.DATA_DIR);
const child = spawn(process.execPath, ['server.js'], { cwd: app, env, stdio: 'inherit' });
const stop = () => { if (child.exitCode === null) child.kill('SIGTERM'); };
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
child.on('exit', async code => {
  await cleanup();
  process.exit(code ?? 0);
});
