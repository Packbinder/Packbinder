// Feste Seitenliste und reine Helfer für `pnpm design:capture` (Spec Designsystem §1, Plan Task 1). Die Aufnahmen selbst macht
// `scripts/design-capture.ts`; hier steht nur, was ohne Browser prüfbar ist (`scripts/design-capture-pages.test.ts`).
import { isAbsolute, relative, resolve } from 'node:path';
import type { Page } from '@playwright/test';

export type DesignPage = {
  id: string;
  /** Deutscher Pfad ab `/de`, wie ihn `src/i18n/routing.ts` übersetzt. */
  path: string;
  /** Element, das nur auf dieser Seite steht; fehlt es, bricht die Aufnahme mit dem Seitennamen ab. */
  expect: { role: 'heading' | 'link' | 'button' | 'dialog' | 'searchbox'; name: string; level?: number; exact?: boolean };
  /** Konto: fehlt = Demo-Admin mit Testbestand, `anonymous` = ohne Anmeldung, sonst ein Testkonto aus `src/core/e2e-seed.ts`. */
  account?: 'anonymous' | `${string}@example.test`;
  /** Nach dem Laden, vor der Aufnahme: Dialog öffnen oder weiternavigieren. */
  setup?: (page: Page) => Promise<void>;
};

const SCREENS = 'bildschirme@example.test';

export const DESIGN_PAGES: DesignPage[] = [
  { id: 'overview', path: '/de', expect: { role: 'heading', name: 'Gesamtwert' } },
  { id: 'collection', path: '/de/bestand', expect: { role: 'heading', name: 'Bestand', level: 1 } },
  { id: 'collection-cards', path: '/de/bestand/karten', expect: { role: 'heading', name: 'Karten', level: 1 } },
  { id: 'collection-sealed', path: '/de/bestand/produkte', expect: { role: 'heading', name: 'Produkte', level: 1 } },
  { id: 'collection-game', path: '/de/bestand/demo-game', expect: { role: 'heading', name: 'Bestand Demo', level: 1 } },
  // Lange Namen und Verlauf: das Konto der Bildschirm-Probe.
  { id: 'collection-cards-long', path: '/de/bestand/karten', account: SCREENS, expect: { role: 'button', name: 'Überraschungsbeutel-Sonderedition mit besonders langem Kartennamen verkaufen' } },
  { id: 'collection-pending', path: '/de/bestand/zu-klaeren', account: 'klaeren@example.test', expect: { role: 'heading', name: 'Offene Zeilen' } },
  { id: 'wishlist', path: '/de/bestand/wunschliste', account: SCREENS, expect: { role: 'heading', name: 'Wunschliste', level: 1 } },
  { id: 'alerts', path: '/de/bestand/hinweise', account: 'hinweise@example.test', expect: { role: 'heading', name: 'Preis-Hinweise', level: 1 } },
  { id: 'collection-review', path: '/de/bestand/rueckblick', account: 'rueckblick@example.test', expect: { role: 'heading', name: 'Monatsrückblick' } },
  { id: 'add', path: '/de/hinzufuegen', expect: { role: 'heading', name: 'Vorschau' } },
  { id: 'add-preview', path: '/de/hinzufuegen', expect: { role: 'button', name: 'Speichern' },
    setup: async page => {
      await page.locator('#set').fill('demo-set'); await page.locator('#number').fill('TG29');
      await page.getByRole('region', { name: 'Vorschau' }).getByText('Überraschung', { exact: true }).waitFor();
    },
  },
  { id: 'add-sealed', path: '/de/hinzufuegen/produkt', expect: { role: 'searchbox', name: 'Name oder Set' } },
  { id: 'add-sealed-empty', path: '/de/hinzufuegen/produkt', expect: { role: 'button', name: 'Produkt anlegen' },
    setup: async page => { const search = page.getByRole('searchbox', { name: 'Name oder Set' }); await search.fill('KeinTrefferDesignprobe'); await search.press('Enter'); },
  },
  { id: 'catalog', path: '/de/katalog', expect: { role: 'heading', name: 'Katalog', level: 1 } },
  { id: 'catalog-game', path: '/de/katalog/demo-game', expect: { role: 'link', name: 'Probeset', exact: false } },
  {
    id: 'catalog-set', path: '/de/katalog/demo-game', expect: { role: 'heading', name: 'Probeset', level: 1, exact: false },
    // Die Set-Adresse enthält eine je Instanz neue ID; deshalb über den Verweis der Spielseite.
    setup: async page => { await page.getByRole('link', { name: /Probeset/ }).first().click(); await page.waitForURL(/\/set\//); },
  },
  { id: 'catalog-cards', path: '/de/katalog/demo-game/karten', expect: { role: 'link', name: 'Probekarte 1 hinzufügen' } },
  { id: 'catalog-sealed', path: '/de/katalog/demo-game/produkte', expect: { role: 'link', name: 'Synthetic Demo Box hinzufügen' } },
  { id: 'calendar', path: '/de/katalog/kalender', expect: { role: 'heading', name: 'Demnächst' } },
  { id: 'review', path: '/de/pruefen', expect: { role: 'heading', name: 'Prüfen', level: 1 } },
  { id: 'search', path: '/de/suche?q=Probe', expect: { role: 'heading', name: 'In deinem Bestand' } },
  { id: 'settings-account', path: '/de/einstellungen/konto', expect: { role: 'heading', name: 'Sprache und Währung' } },
  { id: 'settings-appearance', path: '/de/einstellungen/aussehen', expect: { role: 'heading', name: 'Privatmodus' } },
  { id: 'settings-data', path: '/de/einstellungen/daten', expect: { role: 'heading', name: 'Deine Daten' } },
  { id: 'settings-addons', path: '/de/einstellungen/addons', expect: { role: 'heading', name: 'Noch keine Addons' } },
  { id: 'settings-admin', path: '/de/einstellungen/verwaltung', expect: { role: 'heading', name: 'Katalog-Paket' } },
  { id: 'admin-accounts', path: '/de/einstellungen/verwaltung/konten', expect: { role: 'heading', name: 'Konten' } },
  { id: 'admin-review', path: '/de/einstellungen/verwaltung/prueflisten', expect: { role: 'heading', name: 'Offene Korrekturvorschläge' } },
  { id: 'admin-themes', path: '/de/einstellungen/verwaltung/themes', expect: { role: 'heading', name: 'Themes' } },
  { id: 'admin-log', path: '/de/einstellungen/verwaltung/protokoll', expect: { role: 'heading', name: 'Job-Protokoll' } },
  { id: 'admin-components', path: '/de/einstellungen/verwaltung/bausteine', expect: { role: 'heading', name: 'Bausteine' } },
  { id: 'sign-in', path: '/de/anmelden', account: 'anonymous', expect: { role: 'heading', name: 'Anmelden' } },
  { id: 'register-closed', path: '/de/registrieren', account: 'anonymous', expect: { role: 'heading', name: 'Registrierung geschlossen' } },
  { id: 'forgot-password', path: '/de/passwort-vergessen', account: 'anonymous', expect: { role: 'heading', name: 'Passwort vergessen' } },
  { id: 'imprint', path: '/de/impressum', account: 'anonymous', expect: { role: 'heading', name: 'Impressum' } },
  { id: 'privacy', path: '/de/datenschutz', account: 'anonymous', expect: { role: 'heading', name: 'Datenschutz' } },
  // Leerzustand: ein Testkonto ohne Posten.
  { id: 'empty-collection', path: '/de/bestand', account: 'neu@example.test', expect: { role: 'heading', name: 'Noch nichts eingetragen' } },
  // Fehlerzustand: unbekannte Adresse mit Sitzung (404). Die Fehlergrenze `error.tsx` ist ohne kaputten Code nicht erreichbar.
  { id: 'error', path: '/de/gibt-es-nicht', expect: { role: 'heading', name: '404' } },
  {
    id: 'dialog-sale', path: '/de/bestand/produkte', expect: { role: 'dialog', name: 'Synthetische Box verkaufen' },
    setup: async page => { await page.getByRole('button', { name: 'Synthetische Box verkaufen' }).first().click(); },
  },
  {
    // Rückfrage beim Hinzufügen; legt einen Posten an, deshalb im Zweitkonto, nicht im Demo-Konto der übrigen Seiten.
    id: 'dialog-add', path: '/de/hinzufuegen', account: 'zweit@example.test', expect: { role: 'dialog', name: 'Menge erhöhen?' },
    setup: async page => {
      await page.locator('#set').fill('demo-set');
      await page.locator('#number').fill('TG29');
      await page.getByRole('region', { name: 'Vorschau' }).getByText('Überraschung').first().waitFor();
      await page.locator('#card-price').fill('0');
      await page.locator('#card-price').press('Enter');
      const dialog = page.getByRole('dialog', { name: 'Menge erhöhen?' });
      const saved = page.getByRole('status').filter({ hasText: 'gespeichert' });
      await dialog.or(saved).first().waitFor();
      // Beim ersten Mal entsteht der Posten; erst das zweite Speichern fragt nach der Menge.
      if (!await dialog.isVisible()) await page.keyboard.press('Enter');
    },
  },
];

/** Lokale Pfade aus einer gebauten `sitemap.xml` (nur `<loc>` des eigenen Hosts), in Reihenfolge, ohne Doppelte. */
export function sitemapPaths(xml: string, host = 'https://packbinder.com'): string[] {
  const paths: string[] = [];
  for (const [, loc] of xml.matchAll(/<loc>([^<]+)<\/loc>/g)) {
    const url = loc.replace(/&amp;/g, '&');
    if (!url.startsWith(host + '/')) continue;
    const path = url.slice(host.length);
    if (!paths.includes(path)) paths.push(path);
  }
  if (!paths.length) throw new Error('Sitemap ohne Seiten: zuerst die Projektseite bauen (`pnpm --dir site build`).');
  return paths;
}

export type CaptureArgs = { only: string[] | null; site: boolean; compact: boolean };

export function captureArgs(argv: string[]): CaptureArgs {
  const args: CaptureArgs = { only: null, site: false, compact: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--site') args.site = true;
    else if (arg === '--only') {
      const value = argv[++i];
      if (!value || value.startsWith('--')) throw new Error('--only braucht Seiten-IDs, kommagetrennt');
      args.only = value.split(',').map(id => id.trim()).filter(Boolean);
    } else if (arg === '--density') {
      if (argv[++i] !== 'compact') throw new Error('--density kennt nur compact');
      args.compact = true;
    } else throw new Error(`Unbekanntes Argument ${arg}; erlaubt: --only <id,…>, --site, --density compact`);
  }
  return args;
}

/** Ausgabeordner aus `DESIGN_CAPTURE_DIR`; nie im Repo, damit keine Aufnahme versehentlich committet wird. */
export function captureDir(value: string | undefined, repo: string): string {
  if (!value) throw new Error('DESIGN_CAPTURE_DIR fehlt: Ordner für die Aufnahmen außerhalb des Repos');
  const dir = resolve(value);
  const inside = relative(resolve(repo), dir);
  if (!inside.startsWith('..') && !isAbsolute(inside)) throw new Error('DESIGN_CAPTURE_DIR liegt im Repo; Aufnahmen gehören nicht ins Repo');
  return dir;
}

const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Übersicht: je Seite ein Abschnitt, die Bilder nebeneinander; Pfade relativ zum Ausgabeordner. */
export function indexHtml(pages: { id: string; files: string[] }[]): string {
  const sections = pages.map(({ id, files }) => {
    const shots = files.map(file => `<figure><img src="${escape(`${id}/${file}`)}" alt="${escape(`${id} ${file}`)}" loading="lazy"><figcaption>${escape(file)}</figcaption></figure>`).join('');
    return `<section id="${escape(id)}"><h2>${escape(id)}</h2><div class="row">${shots}</div></section>`;
  }).join('\n');
  const nav = pages.map(({ id }) => `<a href="#${escape(id)}">${escape(id)}</a>`).join(' · ');
  return `<!doctype html>
<html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Packbinder: Aufnahmen</title>
<style>body{font-family:system-ui,sans-serif;margin:1rem;background:#f4f4f4;color:#111}nav{line-height:1.8}section{margin:2rem 0}
.row{display:flex;gap:1rem;align-items:flex-start;overflow-x:auto}figure{margin:0;flex:none}figure img{display:block;max-height:80vh;width:auto;max-width:none;border:1px solid #ccc;background:#fff}
figcaption{font-size:.85rem;padding:.25rem 0}</style></head>
<body><h1>Packbinder: Aufnahmen</h1><nav>${nav}</nav>
${sections}
</body></html>
`;
}
