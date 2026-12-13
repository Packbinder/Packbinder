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
  timeout: 30_000,
  // Lokal 10 Minuten; auf dem geteilten CI-Runner 25 (Lauf 42055665254 brach nach 150 von 157 Tests bei 15:00 ab, der Runner braucht das 2,7-Fache).
  // `scripts/e2e-ci.sh` begrenzt den Container eine Minute darüber; beide Zahlen gemeinsam ändern.
  globalTimeout: (process.env.CI ? 25 : 10) * 60_000,
  globalSetup: './e2e/global-setup.ts',
  reporter: process.env.CI ? [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]] : 'list',
  outputDir: 'test-results',
  use: { baseURL, trace: 'retain-on-failure', screenshot: 'only-on-failure', locale: 'de-DE' },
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
