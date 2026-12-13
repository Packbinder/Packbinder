// `pnpm design:capture [--only <id,…>] [--site] [--density compact]` (Spec Designsystem §1): nimmt nach `pnpm build` alle Seiten
// aus `scripts/design-capture-pages.ts` mit E2E-Testdaten auf, 1440 × 900 und 390 × 844, hell und dunkel, ganze Seite, ohne
// Animationen. `--site` nimmt zusätzlich die gebaute Projektseite (`pnpm --dir site build`) mit allen lokalen Pfaden der Sitemap auf.
// Ausgabe nur nach DESIGN_CAPTURE_DIR (außerhalb des Repos): `<seite>/<breite>-<modus>[-compact].png` und `index.html`.
// Seriell laufen lassen, nicht neben Build oder E2E. Externe Abrufe und Katalogbilder werden abgebrochen.
import { spawn } from 'node:child_process';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { chromium, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { DESIGN_PAGES, captureArgs, captureDir, indexHtml, sitemapPaths, type DesignPage } from './design-capture-pages';
import { blockExternal, setUpDemoAccount, signInAs, startE2EInstance, type E2EInstance } from './e2e-instance';

const VARIANTS = [
  { width: 1440, height: 900, mode: 'light' },
  { width: 1440, height: 900, mode: 'dark' },
  { width: 390, height: 844, mode: 'light' },
  { width: 390, height: 844, mode: 'dark' },
] as const;
type Variant = (typeof VARIANTS)[number];
/** Dichte `compact` wie im Theme-Format (`src/core/themes/format.ts`). */
const COMPACT_SPACING = '0.225rem';

const fileName = (variant: Variant, compact: boolean) => `${variant.width}-${variant.mode}${compact ? '-compact' : ''}.png`;

async function shoot(page: Page, file: string, fullPage = true) {
  await page.evaluate(() => document.fonts.ready);
  const viewport = page.viewportSize();
  if (fullPage && viewport) {
    // Ganze Seite als hohes Sichtfenster: Bei `fullPage` allein stünden feste Leisten (Menü unten am Handy) mitten im Bild.
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    if (height > viewport.height) {
      await page.setViewportSize({ width: viewport.width, height });
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    }
  }
  await page.screenshot({ path: file, fullPage, animations: 'disabled', caret: 'hide' });
}

async function captureApp(browser: Browser, instance: E2EInstance, pages: DesignPage[], out: string, compact: boolean): Promise<number> {
  const contexts = new Map<string, BrowserContext>();
  const contextFor = async (account: DesignPage['account']) => {
    const key = account ?? 'demo';
    let context = contexts.get(key);
    if (context) return context;
    context = await browser.newContext({ reducedMotion: 'reduce', locale: 'de-DE' });
    await blockExternal(context, instance.base);
    const page = await context.newPage();
    if (key === 'demo') await setUpDemoAccount(page, instance);
    else if (key !== 'anonymous') await signInAs(page, instance, key);
    await page.close();
    contexts.set(key, context);
    return context;
  };
  // Das Demo-Konto zuerst: Erst mit dem ersten Konto entstehen die übrigen Testkonten.
  await contextFor(undefined);
  let count = 0;
  for (const designPage of pages) {
    const context = await contextFor(designPage.account);
    await mkdir(join(out, designPage.id), { recursive: true });
    for (const variant of VARIANTS) {
      const page = await context.newPage();
      try {
        await page.setViewportSize({ width: variant.width, height: variant.height });
        await page.emulateMedia({ colorScheme: variant.mode, reducedMotion: 'reduce' });
        await page.goto(instance.base + designPage.path);
        await designPage.setup?.(page);
        await page.evaluate(([mode, spacing]) => {
          const root = document.documentElement;
          root.dataset.mode = mode;
          if (spacing) root.style.setProperty('--density-spacing', spacing);
        }, [variant.mode, compact ? COMPACT_SPACING : ''] as const);
        const { role, name, level, exact = true } = designPage.expect;
        // Kachel und Tabellenzeile stehen je nach Breite beide im DOM; gezählt wird die sichtbare.
        const target = page.getByRole(role, { name, level, exact }).filter({ visible: true }).first();
        try {
          await expect(target).toBeVisible({ timeout: 15_000 });
        } catch {
          throw new Error(`Seite ${designPage.id} (${designPage.path}, ${fileName(variant, compact)}): ${role} „${name}“ fehlt`);
        }
        await page.waitForLoadState('networkidle');
        // Dialoge im Sichtfenster: Bei ganzer Seite stünde ein am unteren Rand festes Blatt mitten im Bild.
        await shoot(page, join(out, designPage.id, fileName(variant, compact)), role !== 'dialog');
        count++;
      } finally {
        await page.close();
      }
    }
    console.log(`${designPage.id}: ${VARIANTS.length} Bilder`);
  }
  for (const context of contexts.values()) await context.close();
  return count;
}

async function freePort(): Promise<number> {
  const socket = createServer();
  await new Promise<void>(resolve => socket.listen(0, '127.0.0.1', () => resolve()));
  const port = (socket.address() as { port: number }).port;
  await new Promise<void>(resolve => socket.close(() => resolve()));
  return port;
}

const siteId = (path: string) => 'site-' + path.replace(/^\/|\/$/g, '').replace(/[^a-z0-9]+/gi, '-').toLowerCase();

/** Gebaute Projektseite über `astro preview` wie `scripts/site-check.ts`; je Pfad der Sitemap eine Seite mit Überschrift. */
async function captureSite(browser: Browser, out: string, only: string[] | null): Promise<number> {
  const paths = sitemapPaths(await readFile('site/dist/sitemap.xml', 'utf8')).filter(path => !only || only.includes(siteId(path)));
  if (!paths.length) return 0;
  const port = await freePort();
  const base = 'http://127.0.0.1:' + port;
  const server = spawn(process.execPath, ['node_modules/astro/bin/astro.mjs', 'preview', '--ignore-lock', '--host', '127.0.0.1', '--port', String(port)], { cwd: 'site', stdio: 'ignore', detached: true });
  let count = 0;
  try {
    for (let i = 0; ; i++) {
      if (server.exitCode !== null) throw new Error('Vorschau der Projektseite beendet; zuerst `pnpm --dir site build`?');
      if (await fetch(base + '/de/').then(r => r.ok, () => false)) break;
      if (i > 120) throw new Error('Vorschau der Projektseite antwortet nicht');
      await new Promise(r => setTimeout(r, 250));
    }
    const context = await browser.newContext({ reducedMotion: 'reduce' });
    await blockExternal(context, base);
    const page = await context.newPage();
    for (const path of paths) {
      const id = siteId(path);
      await mkdir(join(out, id), { recursive: true });
      for (const variant of VARIANTS) {
        await page.setViewportSize({ width: variant.width, height: variant.height });
        await page.emulateMedia({ colorScheme: variant.mode, reducedMotion: 'reduce' });
        await page.goto(base + path);
        try {
          await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 15_000 });
        } catch {
          throw new Error(`Seite ${id} (${path}, ${fileName(variant, false)}): Überschrift fehlt`);
        }
        await shoot(page, join(out, id, fileName(variant, false)));
        count++;
      }
      console.log(`${id}: ${VARIANTS.length} Bilder`);
    }
    await context.close();
  } finally {
    if (server.pid && server.exitCode === null) process.kill(-server.pid, 'SIGTERM');
  }
  return count;
}

/** `index.html` aus allem, was im Ordner liegt: frühere Läufe (etwa `--density compact`) bleiben sichtbar. */
async function writeIndex(out: string) {
  const order = DESIGN_PAGES.map(page => page.id);
  const rank = (id: string) => (order.includes(id) ? order.indexOf(id) : id.startsWith('site-') ? order.length : order.length + 1);
  const dirs = (await readdir(out, { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => entry.name);
  const pages = [];
  for (const id of dirs.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))) {
    const files = (await readdir(join(out, id))).filter(file => file.endsWith('.png')).sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
    if (files.length) pages.push({ id, files });
  }
  await writeFile(join(out, 'index.html'), indexHtml(pages));
}

async function main() {
  const args = captureArgs(process.argv.slice(2));
  const out = captureDir(process.env.DESIGN_CAPTURE_DIR, process.cwd());
  const unknown = (args.only ?? []).filter(id => !id.startsWith('site-') && !DESIGN_PAGES.some(page => page.id === id));
  if (unknown.length) throw new Error(`Unbekannte Seiten: ${unknown.join(', ')}`);
  const pages = DESIGN_PAGES.filter(page => !args.only || args.only.includes(page.id));
  await mkdir(out, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  let total = 0;
  try {
    if (pages.length) {
      const instance = await startE2EInstance();
      try {
        total += await captureApp(browser, instance, pages, out, args.compact);
      } finally {
        await instance.stop();
      }
    }
    if (args.site) total += await captureSite(browser, out, args.only);
  } finally {
    await browser.close();
    await writeIndex(out);
  }
  console.log(`${total} Bilder, Übersicht: ${join(out, 'index.html')}`);
}

void main().catch(error => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
