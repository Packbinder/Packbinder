// Ladezeiten mit Mengen der gehosteten Instanz (TCG-1, Nachweis docs/proofs/2026-11-25-ladezeiten.md). Nur synthetische Daten,
// kein Serverzugriff, kein Abruf echter Quellen. Drei Schritte, seriell:
//   pnpm exec tsx scripts/load-times.ts seed --dir <ordner>                 Instanz mit Live-Mengen anlegen (einmalig, einige Minuten)
//   pnpm exec tsx scripts/load-times.ts pages --dir <ordner> --stats on|off  Serverzeit je Seite über den gebauten Server (nach `pnpm build`)
//   pnpm exec tsx scripts/load-times.ts workers --dir <ordner> --stats on|off Tagesstand und Monatsbericht für alle 50 Konten
// `pages` und `workers` arbeiten auf einer Kopie der Datenbank; `--stats off` entfernt `sqlite_stat1` (wie vor dem ersten Analysieren).
import { createHash } from 'node:crypto';
import { collectionValue } from '../src/core/pricing/value';
import { priceAlerts } from '../src/core/pricing/alerts';
import { listEntryRows } from '../src/core/collection/repo/list';
import { reviewState } from '../src/core/collection/confirm';
import { calendarDay } from '../src/core/pricing/day';
import { spawn, type ChildProcess } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import Database from 'better-sqlite3';
import { hashPassword } from 'better-auth/crypto';
import { closeDatabase, openDatabase, type Db } from '../src/core/db/client';
import { runMigrations } from '../src/core/db/migrate';
import { initializeGames } from '../src/core/catalog/admin';
import { itemSearchText } from '../src/core/catalog/records';
import { setAddress } from '../src/core/catalog/set-address';
import { optimizeDatabase } from '../src/core/db/optimize';
import { openPriceFileWrite, pricesDir } from '../src/core/db/prices/file';
import { closePriceFiles } from '../src/core/db/prices/files';
import { beginImport, type ScopeEntry } from '../src/core/pricing/store/import';
import { markGlobalMigrated } from '../src/core/pricing/store/markers';
import { setPriceProfileSync } from '../src/core/pricing/visibility';
import { SETUP_KEYS, writeSetupMeta } from '../src/core/setup/state';
import { snapshotAll } from '../src/core/pricing/snapshot';
import { sendMonthlyReports } from '../src/core/pricing/monthly-report';
import { random } from '../tests/helpers/price-data';

const { positionals, values } = parseArgs({ allowPositionals: true, options: { dir: { type: 'string' }, stats: { type: 'string', default: 'on' }, runs: { type: 'string', default: '3' }, only: { type: 'string' }, port: { type: 'string', default: '3277' }, 'cpu-prof-dir': { type: 'string' }, day: { type: 'string' } } });
const mode = positionals[0]; const root = resolve(values.dir ?? '');
if (!values.dir || !['seed', 'pages', 'workers', 'parts'].includes(mode)) { console.error('Aufruf: load-times.ts seed|pages|workers|parts --dir <ordner> [--stats on|off]'); process.exit(2); }

// Mengen wie live (Stand 24.11.2026): Karten und Produkte je Spiel, rund 135.000 Objekte; Cardmarket-Schlüssel je Variante mit
// Preisfeld, TCGCSV je Variante eigener Schlüssel. `cmFields`: Wertfelder der Preisdatei mit Verlauf, dazu Referenzen ohne Verlauf.
type GameSpec = { id: string; cards: number; sealed: number; perSet: number; cm: Record<string, string>; usd: string[]; refs: string[] };
const GAMES: GameSpec[] = [
  { id: 'pokemon', cards: 42_000, sealed: 3_000, perSet: 150, cm: { normal: 'trend', holo: 'trend', reverse: 'trend-holo' }, usd: ['normal', 'holo', 'reverse'], refs: ['avg7', 'avg30'] },
  { id: 'magic', cards: 38_000, sealed: 2_000, perSet: 150, cm: { nonfoil: 'trend', foil: 'trend-foil', etched: 'trend-foil' }, usd: ['nonfoil', 'foil'], refs: ['avg7', 'avg30', 'avg7-foil', 'avg30-foil'] },
  { id: 'yugioh', cards: 23_500, sealed: 1_500, perSet: 120, cm: { normal: 'trend' }, usd: [], refs: ['avg7', 'avg30'] },
  { id: 'one-piece', cards: 13_000, sealed: 678, perSet: 130, cm: { normal: 'trend' }, usd: [], refs: ['avg7', 'avg30'] },
  { id: 'riftbound', cards: 1_900, sealed: 100, perSet: 300, cm: { normal: 'trend' }, usd: [], refs: ['avg7', 'avg30'] },
  { id: 'lorcana', cards: 5_600, sealed: 400, perSet: 200, cm: { normal: 'trend', foil: 'trend-foil' }, usd: ['normal', 'foil'], refs: ['avg7', 'avg30', 'avg7-foil', 'avg30-foil'] },
  { id: 'cyberpunk', cards: 3_200, sealed: 122, perSet: 160, cm: { normal: 'trend' }, usd: [], refs: ['avg7', 'avg30'] },
];
const SEALED_CATEGORIES = ['booster', 'display', 'etb_bundle', 'box_collection', 'deck', 'tin', 'blister'];
const RARITIES = ['Common', 'Uncommon', 'Rare', 'Holo Rare', 'Ultra Rare', 'Secret Rare'];
const ACCOUNTS = 50; const OTHER_ENTRIES = 1_000; const PRICE_DAYS = 30; const SNAPSHOT_DAYS = 365;
const TODAY = '2026-11-24'; const NOW = new Date(`${TODAY}T10:00:00Z`);
const WORDS = Array.from({ length: 400 }, (_, n) => ['Ka', 'Lo', 'Mi', 'Ra', 'Te', 'Vu', 'Zen', 'Pa', 'Dro', 'Fi'][n % 10] + ['ron', 'bel', 'dax', 'mir', 'tus', 'gon', 'li', 'ver', 'sha', 'qua'][Math.floor(n / 10) % 10] + ['', 'ix', 'ara', 'or'][Math.floor(n / 100)]);
const pad = (n: number, w = 22) => String(n).padStart(w, '0');
const itemId = (n: number) => `01K8${pad(n)}`;
const dayOf = (offset: number) => new Date(Date.parse(`${TODAY}T00:00:00Z`) - offset * 86_400_000).toISOString().slice(0, 10);
const dbFile = (dir: string) => join(dir, 'packbinder.sqlite');

type Item = { n: number; id: string; game: GameSpec; kind: 'card' | 'sealed'; setId: string; cm: string; variants: string[]; usd: Record<string, string> };

async function seed() {
  if (existsSync(root)) { console.error(`Ordner existiert schon: ${root}`); process.exit(1); }
  const data = join(root, 'data'); mkdirSync(data, { recursive: true });
  const db = await openDatabase(data); await runMigrations(db, { migrationsDir: resolve('drizzle') }); initializeGames(db);
  const c = db.$client; const next = random(20261125); const at = NOW.toISOString();
  const password = Buffer.from(Array.from({ length: 18 }, () => Math.floor(next() * 256))).toString('base64url');
  // Konten: das erste ist Admin; alle teilen den Passwort-Hash (nur zum Anmelden des Messlaufs), alle bestätigt, Monatsbericht an.
  const hash = await hashPassword(password);
  const users = Array.from({ length: ACCOUNTS }, (_, n) => `u${pad(n, 4)}`);
  c.transaction(() => {
    const u = c.prepare('INSERT INTO user (id, name, email, email_verified, created_at, updated_at, country, locale, role) VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?)');
    const a = c.prepare("INSERT INTO account (id, account_id, provider_id, user_id, password, created_at, updated_at) VALUES (?, ?, 'credential', ?, ?, ?, ?)");
    const p = c.prepare('INSERT INTO user_preference (user_id, price_alerts_on, monthly_report_on) VALUES (?, ?, 1)');
    users.forEach((id, n) => {
      const ms = Date.parse('2025-11-01T00:00:00Z') + n * 3_600_000;
      u.run(id, `Synthetic ${n}`, `load-${n}@example.test`, ms, ms, 'DE', 'de', n === 0 ? 'admin' : 'user');
      a.run(`acc-${id}`, id, id, hash, ms, ms); p.run(id, n === 0 ? 1 : 0);
    });
    c.prepare('INSERT INTO account_currency (user_id, currencies) VALUES (?, ?)').run(users[0], JSON.stringify(['EUR', 'USD']));
    c.prepare('UPDATE catalog_game SET enabled = 1, last_sync_at = ?').run(at);
    c.prepare("INSERT INTO instance_meta (key, value) VALUES ('source:tcgcsv:enabled', 'true')").run();
  })();
  writeSetupMeta(db, SETUP_KEYS.completedAt, at); writeSetupMeta(db, SETUP_KEYS.bootstrap, 'done');
  setPriceProfileSync(db, 'pro'); markGlobalMigrated(db, new Date('2025-10-01T00:00:00Z'));

  // Katalog: Sets, Karten und Produkte, Preisschlüssel.
  const items: Item[] = []; let n = 0; let cmProduct = 0; let usdProduct = 0; let keys = 0;
  const setsOf = new Map<string, string[]>(); let setNo = 0;
  c.transaction(() => {
    const set = c.prepare('INSERT INTO catalog_set (id, game_id, code, slug, name_en, release_date, field_origin, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
    const item = c.prepare('INSERT INTO catalog_item (id, game_id, kind, set_id, number, number_key, slug, name_en, name_search, rarity, variants, category, languages, release_date, field_origin, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    const key = c.prepare('INSERT INTO catalog_price_key (item_id, variant, source, external_id, field) VALUES (?, ?, ?, ?, ?)');
    for (const g of GAMES) {
      const sets = Math.ceil(g.cards / g.perSet); const ids: string[] = [];
      for (let s = 0; s < sets; s++) {
        const id = `01K9${pad(++setNo)}`; const code = `S${pad(s, 4)}`;
        set.run(id, g.id, code, `${g.id}/${code}`, `Synthetic ${WORDS[s % WORDS.length]} ${s}`, dayOf(3000 - s * 8), '{}', at, at); ids.push(id);
      }
      setsOf.set(g.id, ids);
      const variants = Object.keys(g.cm);
      for (let i = 0; i < g.cards + g.sealed; i++) {
        const kind = i < g.cards ? 'card' : 'sealed'; const id = itemId(++n); const setId = ids[kind === 'card' ? Math.floor(i / g.perSet) : i % ids.length];
        const nameEn = `${WORDS[Math.floor(next() * WORDS.length)]} ${WORDS[Math.floor(next() * WORDS.length)]}${kind === 'sealed' ? ' Booster Box' : ''}`;
        const number = kind === 'card' ? String(i % g.perSet + 1) : null;
        item.run(id, g.id, kind, setId, number, number, `${g.id}/${id}`, nameEn, itemSearchText(nameEn, null), kind === 'card' ? RARITIES[i % RARITIES.length] : null,
          kind === 'card' ? JSON.stringify(variants) : null, kind === 'sealed' ? SEALED_CATEGORIES[i % SEALED_CATEGORIES.length] : null,
          kind === 'sealed' ? JSON.stringify(['en', 'de']) : null, kind === 'sealed' ? dayOf(i % 2000) : null, '{}', at, at);
        const cm = String(++cmProduct); const usd: Record<string, string> = {};
        if (kind === 'card') {
          for (const v of variants) { key.run(id, v, 'cardmarket', cm, g.cm[v]); keys++; }
          const pid = ++usdProduct;
          for (const v of g.usd) { usd[v] = `${pid}:${v}`; key.run(id, v, 'tcgcsv', usd[v], 'marketPrice'); keys++; }
        } else { key.run(id, '', 'cardmarket', cm, 'trend'); keys++; }
        items.push({ n, id, game: g, kind, setId, cm, variants, usd });
      }
    }
  })();
  console.log(JSON.stringify({ items: items.length, priceKeys: keys }));

  // Bestand: das Hauptkonto mit 3.200 aktiven Posten (überwiegend Pokémon-Karten, Sealed mehrerer Spiele), dazu Archiv,
  // Wunschliste, „Zu klären“, Ordner; 49 weitere Konten mit je 1.000 Posten.
  const pick = <T>(list: T[]) => list[Math.floor(next() * list.length)];
  const byGame = (id: string, kind: 'card' | 'sealed') => items.filter(i => i.game.id === id && i.kind === kind);
  const pokemonCards = byGame('pokemon', 'card'); const sealedOf = Object.fromEntries(GAMES.map(g => [g.id, byGame(g.id, 'sealed')]));
  const cards = items.filter(i => i.kind === 'card'); const sealed = items.filter(i => i.kind === 'sealed');
  let entryNo = 0; const mainEntries: string[] = [];
  c.transaction(() => {
    const folder = c.prepare('INSERT INTO collection_folder (id, user_id, name, name_key, created_at) VALUES (?, ?, ?, ?, ?)');
    const entry = c.prepare(`INSERT INTO collection_entry (id, user_id, item_id, quantity, language, variant, condition, purchase_minor, purchase_currency, purchase_date, folder_id, note, created_at, updated_at, owned_since, status, status_at, sale_minor, sale_currency, grade_company, grade_label)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'EUR', ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const [u, userId] of users.entries()) {
      const folders = u === 0 ? Array.from({ length: 5 }, (_, f) => { const id = `folder-${userId}-${f}`; folder.run(id, userId, `Ordner ${f}`, `ordner ${f}`, at); return id; }) : [];
      const plan: { item: Item; status: string }[] = [];
      if (u === 0) {
        for (let i = 0; i < 2_800; i++) plan.push({ item: pick(pokemonCards), status: 'active' });
        const sealedPlan: [string, number][] = [['pokemon', 200], ['magic', 60], ['yugioh', 40], ['one-piece', 50], ['lorcana', 30], ['cyberpunk', 10], ['riftbound', 10]];
        for (const [game, count] of sealedPlan) for (let i = 0; i < count; i++) plan.push({ item: pick(sealedOf[game]), status: 'active' });
        for (let i = 0; i < 150; i++) plan.push({ item: pick(pokemonCards), status: 'sold' });
        for (let i = 0; i < 30; i++) plan.push({ item: pick(sealedOf.pokemon), status: 'opened' });
        for (let i = 0; i < 20; i++) plan.push({ item: pick(sealedOf.pokemon), status: 'ordered' });
      } else {
        for (let i = 0; i < OTHER_ENTRIES - 100; i++) plan.push({ item: pick(cards), status: 'active' });
        for (let i = 0; i < 100; i++) plan.push({ item: pick(sealed), status: 'active' });
      }
      for (const { item, status } of plan) {
        const id = `e${pad(++entryNo, 25)}`; const since = `${dayOf(Math.floor(next() * 400))}T12:00:00.000Z`;
        const purchase = next() < 0.7 ? 50 + Math.floor(next() * 20_000) : null; const graded = item.kind === 'card' && next() < 0.02;
        entry.run(id, userId, item.id, 1 + Math.floor(next() * 3), next() < 0.5 ? 'de' : 'en', item.kind === 'card' ? pick(item.variants) : null,
          item.kind === 'card' ? 'NM' : 'sealed', purchase, purchase ? since.slice(0, 10) : null, folders.length && next() < 0.3 ? pick(folders) : null, at, at, since, status,
          status === 'active' ? null : dayOf(Math.floor(next() * 200)), status === 'sold' ? 100 + Math.floor(next() * 5_000) : null, status === 'sold' ? 'EUR' : null,
          graded ? 'PSA' : null, graded ? '10' : null);
        if (u === 0 && status === 'active') mainEntries.push(id);
      }
    }
    const wish = c.prepare('INSERT INTO wishlist_item (id, user_id, item_id, variant, language, created_at, target_minor, target_currency) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    const wished = new Set<string>();
    while (wished.size < 300) wished.add(pick(cards).id);
    [...wished].forEach((id, i) => wish.run(`wish-${i}`, users[0], id, null, null, at, i % 3 === 0 ? 500 + i : null, i % 3 === 0 ? 'EUR' : null));
    const pending = c.prepare("INSERT INTO import_pending (id, user_id, reason, kind, game_id, name, set_name, number, variant, language, condition, quantity, created_at) VALUES (?, ?, 'no-match', 'card', 'pokemon', ?, ?, ?, 'normal', 'de', 'NM', 1, ?)");
    for (let i = 0; i < 150; i++) pending.run(`pending-${i}`, users[0], `Synthetic pending ${i}`, `Synthetic Set ${i % 20}`, String(i), at);
  })();

  // Tagesstände über ein Jahr je Konto, Spiel und Art (synthetische Summen in EUR, beim Hauptkonto auch USD).
  c.transaction(() => {
    const snap = c.prepare(`INSERT INTO collection_snapshot (user_id, day, game_id, kind, purchase_fallback_minor, cost_minor, pieces, pieces_without_value, cost_pieces, sources, price_day, recorded_at, origin, timezone, hint, currencies)
      VALUES (?, ?, ?, ?, 0, ?, ?, 0, ?, ?, ?, ?, 'job', 'Europe/Berlin', '[]', ?)`);
    for (const [u, userId] of users.entries()) {
      const groups = c.prepare("SELECT i.game_id AS game, i.kind, sum(e.quantity) AS pieces FROM collection_entry e JOIN catalog_item i ON i.id = e.item_id WHERE e.user_id = ? AND e.status = 'active' GROUP BY 1, 2").all(userId) as { game: string; kind: string; pieces: number }[];
      for (let d = SNAPSHOT_DAYS; d >= 1; d--) {
        const day = dayOf(d);
        for (const g of groups) {
          const market = g.pieces * (800 + Math.floor(next() * 400) + (SNAPSHOT_DAYS - d));
          const sources = JSON.stringify({ cardmarket: { market_minor: market, pieces: g.pieces, purchase_minor: g.pieces * 700, pieces_without_purchase: Math.floor(g.pieces * 0.3) } });
          const currencies = u === 0 && g.kind === 'card' ? JSON.stringify({ USD: { purchase_fallback_minor: 0, cost_minor: 0, cost_pieces: 0, pieces_without_value: 0, sources: { tcgcsv: { market_minor: market, pieces: g.pieces, purchase_minor: 0, pieces_without_purchase: g.pieces } }, price_day: day, hint: [] } }) : null;
          snap.run(userId, day, g.game, g.kind, g.pieces * 700, g.pieces, Math.floor(g.pieces * 0.7), sources, day, `${day}T21:53:00.000Z`, currencies);
        }
      }
    }
    // Protokoll der Verwaltung: ein Jahr Läufe; die jüngsten `ok` verhindern das Nachholen (kein Abruf beim Start des Messservers).
    const run = c.prepare("INSERT INTO job_run (job_id, started_at, finished_at, status, message) VALUES (?, ?, ?, 'ok', ?)");
    for (let d = SNAPSHOT_DAYS; d >= 1; d--) for (const job of ['price-sync', 'collection-snapshot', 'catalog-sync', 'auth-cleanup', 'monthly-report']) run.run(job, `${dayOf(d)}T05:41:00.000Z`, `${dayOf(d)}T05:42:00.000Z`, JSON.stringify({ result: { synthetic: true } }));
    for (const job of ['price-sync', 'collection-snapshot', 'catalog-sync', 'auth-cleanup']) run.run(job, '2099-01-01T00:00:00.000Z', '2099-01-01T00:00:01.000Z', '{}');
  })();

  // Preisdateien je Spiel wie die Größenproben: 30 Tage, je Tag 33 % der Wertfelder und 27 % der Referenzen geändert.
  const dir = pricesDir(data);
  for (const g of GAMES) {
    const own = items.filter(i => i.game.id === g.id);
    const valueFields = [...new Set(Object.values(g.cm))];
    const cmScope: ScopeEntry[] = own.flatMap(i => [...valueFields.map(field => ({ externalId: i.cm, field, history: true })), ...g.refs.map(field => ({ externalId: i.cm, field, history: false }))]);
    const usdScope: ScopeEntry[] = own.flatMap(i => Object.values(i.usd).map(externalId => ({ externalId, field: 'marketPrice', history: true })));
    const cmState = Int32Array.from(cmScope, () => 50 + Math.floor(next() * 50_000)); const usdState = Int32Array.from(usdScope, () => 50 + Math.floor(next() * 50_000));
    const file = openPriceFileWrite(dir, g.id);
    const started = performance.now();
    for (let d = PRICE_DAYS; d >= 1; d--) {
      const day = dayOf(d); const change = (state: Int32Array, scope: ScopeEntry[]) => { if (d < PRICE_DAYS) scope.forEach((s, k) => { if (next() < (s.history ? 0.33 : 0.27)) state[k] = Math.max(1, state[k] + (next() < 0.5 ? -1 : 1) * (1 + Math.floor(next() * 200))); }); };
      change(cmState, cmScope); change(usdState, usdScope);
      for (const [source, currency, scope, state] of [['cardmarket', 'EUR', cmScope, cmState], ['tcgcsv', 'USD', usdScope, usdState]] as const) {
        if (!scope.length) continue;
        const job = beginImport(file, { source, currency, scope });
        let fields: Record<string, number | null> = {}; let id = scope[0].externalId;
        scope.forEach((s, k) => { if (s.externalId !== id) { job.add(id, fields); fields = {}; id = s.externalId; } fields[s.field] = state[k] / 100; });
        job.add(id, fields);
        job.commit({ day, now: new Date(`${day}T06:41:00Z`), dataCreatedAt: null });
      }
    }
    file.close();
    console.log(JSON.stringify({ game: g.id, cmSeries: cmScope.length, usdSeries: usdScope.length, importMs: Math.round(performance.now() - started) }));
  }
  closePriceFiles(dir);
  optimizeDatabase(db);
  await closeDatabase(db);
  const main = items.find(i => i.game.id === 'pokemon' && i.kind === 'card')!;
  const meta = { password, email: 'load-0@example.test', mainEntry: mainEntries[0], mainSet: main.setId, sets: Object.fromEntries([...setsOf].map(([g, ids]) => [g, ids[1]])) };
  writeFileSync(join(root, 'meta.json'), JSON.stringify(meta, null, 2), { mode: 0o600 });
}

/** Kopie der gesäten Datenbank für einen Lauf; `stats off` entfernt die Statistik. */
function freshCopy(stats: string): string {
  const src = join(root, 'data'); const dst = join(root, `run-${stats}`);
  rmSync(dst, { recursive: true, force: true }); cpSync(src, dst, { recursive: true });
  if (stats === 'off') dropStats(dst);
  return dst;
}
function dropStats(data: string) {
  const c = new Database(dbFile(data));
  try { if (c.prepare("SELECT 1 FROM sqlite_master WHERE name = 'sqlite_stat1'").get()) c.exec('DROP TABLE sqlite_stat1'); } finally { c.close(); }
}
const statsRows = (data: string) => { const c = new Database(dbFile(data), { readonly: true }); try { return (c.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name = 'sqlite_stat1'").get() as { n: number }).n ? (c.prepare('SELECT count(*) AS n FROM sqlite_stat1').get() as { n: number }).n : 0; } finally { c.close(); } };

type Meta = { password: string; email: string; mainEntry: string; mainSet: string; sets: Record<string, string> };
function pagesOf(meta: Meta): [string, string][] {
  const setName = (id: string) => { const c = new Database(dbFile(join(root, 'data')), { readonly: true }); try { const s = c.prepare('SELECT id, code, name_en AS nameEn FROM catalog_set WHERE id = ?').get(id) as { id: string; code: string; nameEn: string }; return setAddress(s); } finally { c.close(); } };
  const list: [string, string][] = [
    ['Übersicht', '/de'], ['Bestand', '/de/bestand'], ['Bestand Karten', '/de/bestand/karten'], ['Bestand Karten Seite 20', '/de/bestand/karten?page=20'],
    ['Bestand Karten nach Set', '/de/bestand/karten?sort=set'], ['Bestand Karten Set-Filter', `/de/bestand/karten?set=${meta.mainSet}`],
    ['Bestand Karten verkauft', '/de/bestand/karten?archiv=verkauft'], ['Bestand Produkte', '/de/bestand/produkte'], ['Bestand Pokémon', '/de/bestand/pokemon'],
    ['Bestand Pokémon Karten', '/de/bestand/pokemon/karten'], ['Posten-Detail', `/de/bestand/karten?posten=${meta.mainEntry}`],
    ['Wunschliste', '/de/bestand/wunschliste'], ['Preis-Hinweise', '/de/bestand/hinweise'], ['Monatsrückblick', '/de/bestand/rueckblick'],
    ['Zu klären', '/de/bestand/zu-klaeren'], ['Prüfen', '/de/pruefen'], ['Suche oben', '/de/suche?q=Kabel'], ['Hinzufügen', '/de/hinzufuegen'],
    ['Hinzufügen Produkt', '/de/hinzufuegen/produkt'], ['Katalog', '/de/katalog'], ['Kalender', '/de/katalog/kalender'],
  ];
  for (const g of GAMES) {
    const set = setName(meta.sets[g.id]);
    list.push([`Katalog ${g.id}`, `/de/katalog/${g.id}`], [`Katalog ${g.id} Set`, `/de/katalog/${g.id}/set/${set}`], [`Katalog ${g.id} Set fehlend`, `/de/katalog/${g.id}/set/${set}?filter=fehlend`],
      [`Katalog ${g.id} Master-Set`, `/de/katalog/${g.id}/set/${set}?master=1`], [`Katalog ${g.id} Karten`, `/de/katalog/${g.id}/karten`],
      [`Katalog ${g.id} Karten Seltenheit`, `/de/katalog/${g.id}/karten?seltenheit=Rare`], [`Katalog ${g.id} Karten Suche`, `/de/katalog/${g.id}/karten?q=Kabel`],
      [`Katalog ${g.id} Karten im Bestand`, `/de/katalog/${g.id}/karten?filter=im-bestand`], [`Katalog ${g.id} Produkte`, `/de/katalog/${g.id}/produkte`],
      [`Katalog ${g.id} Produkte Art`, `/de/katalog/${g.id}/produkte?art=display`]);
  }
  list.push(['Einstellungen Konto', '/de/einstellungen/konto'], ['Einstellungen Daten', '/de/einstellungen/daten'], ['Verwaltung', '/de/einstellungen/verwaltung'],
    ['Verwaltung Konten', '/de/einstellungen/verwaltung/konten'], ['Verwaltung Protokoll', '/de/einstellungen/verwaltung/protokoll'],
    ['Verwaltung Prüflisten', '/de/einstellungen/verwaltung/prueflisten'], ['Export JSON', '/api/export'], ['Export CSV', '/api/export.csv']);
  return values.only ? list.filter(([name]) => new RegExp(values.only!).test(name)) : list;
}

const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
async function startServer(data: string, port: string): Promise<ChildProcess> {
  const app = resolve('.next/standalone');
  if (!existsSync(join(app, 'server.js'))) throw Error('Kein Standalone-Build: zuerst `pnpm build`.');
  const profile = values['cpu-prof-dir'] ? ['--cpu-prof', `--cpu-prof-dir=${resolve(values['cpu-prof-dir'])}`] : [];
  const child = spawn(process.execPath, [...profile, 'server.js'], { cwd: app, stdio: ['ignore', 'ignore', 'inherit'], env: {
    PATH: process.env.PATH, HOME: process.env.HOME, TZ: 'Europe/Berlin', NODE_ENV: 'production', PORT: port, HOSTNAME: '127.0.0.1', BASE_URL: `http://127.0.0.1:${port}`,
    DATA_DIR: data, MIGRATIONS_DIR: resolve('drizzle'), WORKER_DIR: join(app, 'dist/worker'), CATALOG_UPDATE: 'false', CATALOG_URL: 'off', CATALOG_PACKAGE: 'off',
    REGISTRATION_OPEN: 'false', SIGNUP_LIMIT_PER_HOUR: '1000' } });
  for (let i = 0; i < 600; i++) {
    if (child.exitCode !== null) throw Error(`Server beendet (${child.exitCode})`);
    try { if ((await fetch(`http://127.0.0.1:${port}/api/health`)).ok) return child; } catch { /* startet noch */ }
    await new Promise(r => setTimeout(r, 100));
  }
  throw Error('Server startet nicht');
}
async function stopServer(child: ChildProcess) { if (child.exitCode === null) { child.kill('SIGTERM'); await new Promise(r => child.once('exit', r)); } }
async function signIn(base: string, meta: Meta): Promise<string> {
  const res = await fetch(`${base}/api/auth/sign-in/email`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ email: meta.email, password: meta.password }) });
  if (!res.ok) throw Error(`Anmeldung ${res.status}`);
  return res.headers.getSetCookie().map(c => c.split(';')[0]).join('; ');
}
async function timed(base: string, path: string, cookie: string): Promise<{ ms: number; status: number }> {
  const started = performance.now();
  const res = await fetch(`${base}${path}`, { headers: { cookie, origin: base }, redirect: 'manual', signal: AbortSignal.timeout(300_000) });
  const body = await res.arrayBuffer();
  if (res.status >= 400) process.stderr.write(`${path} ${res.status}: ${Buffer.from(body).toString('utf8', 0, 300)}\n`);
  return { ms: performance.now() - started, status: res.status };
}

async function pages() {
  const meta = JSON.parse(readFileSync(join(root, 'meta.json'), 'utf8')) as Meta; const runs = Number(values.runs); const port = values.port!; const base = `http://127.0.0.1:${port}`;
  const list = pagesOf(meta); const cold = new Map<string, number[]>(); const warm = new Map<string, number[]>(); const status = new Map<string, number>();
  for (let r = 0; r < runs; r++) {
    const data = freshCopy(values.stats!);
    const server = await startServer(data, port);
    try {
      // Der Start analysiert (`optimizeDatabase`); ohne Statistik wird sie danach entfernt, die Verbindung des Servers lädt das Schema neu.
      if (values.stats === 'off') dropStats(data);
      const cookie = await signIn(base, meta);
      for (const [name, path] of list) {
        const first = await timed(base, path, cookie); (cold.get(name) ?? cold.set(name, []).get(name)!).push(first.ms); status.set(name, first.status);
        if (r === runs - 1) for (let w = 0; w < 3; w++) (warm.get(name) ?? warm.set(name, []).get(name)!).push((await timed(base, path, cookie)).ms);
        process.stderr.write(`${r + 1}/${runs} ${name}: ${Math.round(first.ms)} ms (${first.status})\n`);
      }
      console.error(`sqlite_stat1-Zeilen nach dem Lauf: ${statsRows(data)}`);
    } finally { await stopServer(server); }
  }
  const rows = list.map(([name, path]) => ({ name, path, status: status.get(name), coldMs: Math.round(median(cold.get(name)!)), warmMs: Math.round(median(warm.get(name)!)) }));
  console.log(JSON.stringify({ stats: values.stats, runs, rows }, null, 1));
}

async function workers() {
  const data = freshCopy(values.stats!);
  const db: Db = await openDatabase(data);
  try {
    const timezone = 'Europe/Berlin'; const out: Record<string, number> = {};
    for (let r = 0; r < Number(values.runs); r++) {
      let started = performance.now();
      const snap = await snapshotAll(new Date(`${TODAY}T21:53:00Z`), { db, timezone, maxAgeDays: 7 });
      const snapshotMs = performance.now() - started;
      if (snap.recorded !== ACCOUNTS || snap.failed) throw Error(`Tagesstand: ${JSON.stringify(snap)}`);
      db.$client.prepare('UPDATE user_preference SET monthly_report_last = NULL').run(); db.$client.prepare('DELETE FROM monthly_report_token').run();
      started = performance.now();
      const report = await sendMonthlyReports({ db, now: new Date(`${TODAY}T05:37:00Z`), signal: new AbortController().signal, sendMail: async () => {}, baseUrl: 'http://127.0.0.1', timezone, pauseMs: 0 });
      const reportMs = performance.now() - started;
      if (report.sent !== ACCOUNTS) throw Error(`Monatsbericht: ${JSON.stringify(report)}`);
      (out[`snapshotMs${r}`] = Math.round(snapshotMs)); (out[`reportMs${r}`] = Math.round(reportMs));
    }
    const snaps = Object.entries(out).filter(([k]) => k.startsWith('snapshot')).map(([, v]) => v); const reports = Object.entries(out).filter(([k]) => k.startsWith('report')).map(([, v]) => v);
    console.log(JSON.stringify({ stats: values.stats, accounts: ACCOUNTS, snapshotMedianMs: median(snaps), snapshotPerAccountMs: Math.round(median(snaps) / ACCOUNTS), reportMedianMs: median(reports), reportPerAccountMs: Math.round(median(reports) / ACCOUNTS), runs: out }));
  } finally { closePriceFiles(pricesDir(data)); await closeDatabase(db); }
}

/** Teilberechnungen ohne HTTP; Digest der vollständigen Ergebnisse zum Vergleich desselben Datenstands. */
async function parts() {
  const data = join(root, 'data'); const db = await openDatabase(data);
  const ctx = { userId: 'u0000', role: 'admin' as const, db };
  const day = values.day ?? calendarDay(new Date(), 'Europe/Berlin');
  const opts = { timezone: 'Europe/Berlin', now: new Date(`${day}T12:00:00Z`) };
  try {
    const tasks = {
      value: () => collectionValue(ctx, {}, opts),
      cardsValue: () => collectionValue(ctx, { kind: 'card' }, opts),
      alerts: () => priceAlerts(ctx, { today: day, ...opts }),
      list: async () => { const { value: _value, ...page } = await listEntryRows(ctx, { kind: 'card', locale: 'de' }, opts); void _value; return page; },
      menu: () => reviewState(ctx),
    };
    const result: Record<string, unknown> = {};
    for (const [name, run] of Object.entries(tasks)) {
      const times: number[] = []; let value: unknown;
      for (let i = 0; i < 6; i++) { const started = performance.now(); value = await run(); times.push(performance.now() - started); }
      result[name] = { firstMs: Math.round(times[0]), medianMs: Math.round(median(times.slice(1))), sha256: createHash('sha256').update(JSON.stringify(value)).digest('hex') };
    }
    console.log(JSON.stringify({ day, parts: result }, null, 2));
  } finally { closePriceFiles(pricesDir(data)); await closeDatabase(db); }
}

void (mode === 'seed' ? seed() : mode === 'pages' ? pages() : mode === 'parts' ? parts() : workers()).catch(error => { console.error(error); process.exit(1); });
