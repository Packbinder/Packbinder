import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig, devices } from '@playwright/test';

// E2E (Plan M5): Chromium und iPhone-Proben mit WebKit, seriell, höchstens 10 Minuten. Lokal startet `scripts/e2e-server.mjs` den gebauten
// Standalone-Server auf frischen Daten; in der CI zeigt E2E_BASE_URL auf den Container des amd64-Images.
// Passwort nur über TEST_PASSWORD; schon hier gesetzt, damit der lokale Server (E2E-Zweitkonto) und die Worker dasselbe haben.
process.env.TEST_PASSWORD ||= randomBytes(18).toString('base64url');
const external = process.env.E2E_BASE_URL;
const baseURL = external ?? 'http://localhost:3210';
// Testdaten (A4): lokal legt der Server sie hier an, das Setup liest den Export daraus; Worker erben den Pfad.
if (!external) process.env.E2E_DATA_DIR ||= join(tmpdir(), `packbinder-e2e-data-${process.pid}`);

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: !!process.env.CI,
  // Lokal 30 s je Test und 10 Minuten gesamt. Auf dem geteilten CI-Runner 60 s und 40 Minuten: Dort brauchte die Suite zuletzt
  // 35,3 Minuten, einzelne Tests über 30 s (Nachweis docs/proofs/2026-12-16-e2e-zeitlimit.md). `scripts/e2e-ci.sh` begrenzt den Container
  // drei Minuten darüber (Bild laden, Start, Bericht); beide Zahlen gemeinsam ändern.
  timeout: process.env.CI ? 60_000 : 30_000,
  globalTimeout: (process.env.CI ? 40 : 10) * 60_000,
  globalSetup: './e2e/global-setup.ts',
  reporter: 'list',
  outputDir: 'test-results',
  // In der CI (auch bei `scripts/e2e-ci.sh` von Hand) ohne Trace und Fehlerbild: Sie lädt keine Artefakte hoch, und der Trace kostet bei
  // jedem Test Zeit, auch bei grünen. Zum Nachstellen lokal laufen lassen.
  use: { baseURL, trace: process.env.CI ? 'off' : 'retain-on-failure', screenshot: process.env.CI ? 'off' : 'only-on-failure', locale: 'de-DE' },
  projects: [
    { name: 'setup', testMatch: /.*\.setup\.ts/, use: { ...devices['Desktop Chrome'] } },
    { name: 'chromium', testMatch: /.*\.spec\.ts/, grepInvert: /iPhone safe areas/, dependencies: ['setup'], use: { ...devices['Desktop Chrome'] } },
    { name: 'webkit-iphone', testMatch: /screens\.spec\.ts/, grep: /iPhone safe areas/, dependencies: ['setup'], use: { ...devices['iPhone 15'] } },
  ],
  webServer: external ? undefined : {
    command: 'node scripts/e2e-server.mjs',
    url: `${baseURL}/api/health`,
    reuseExistingServer: false,
    // Der Server räumt seinen Temp-Ordner beim Beenden selbst auf.
    gracefulShutdown: { signal: 'SIGTERM', timeout: 10_000 },
    timeout: 60_000,
    stdout: 'pipe',
    stderr: 'pipe',
  },
});
