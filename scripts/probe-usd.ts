// Probelauf USD über TCGCSV (Plan Preise T4.8, Spec Preise §3, §7). Je Spiel (Magic, Pokémon, Lorcana) ein vollständiger Abruf aller
// Gruppen über das Modul (`withGuideFile`, Budget und Abstand wie im Betrieb), danach derselbe Strom ohne Netz über `syncPrices` in eine
// Wegwerf-Preisdatei mit Profil Pro (alle Reihen mit Verlauf). Dazu die Zuordnung aus der Katalogquelle mit genau den Abfragen, die der
// Katalogabruf ohnehin macht: Lorcana ganz (LorcanaJSON), Magic ein Set (MTGJSON), Pokémon eine Karte (TCGdex, nur Feldprüfung).
// Ausgabe nur Zahlen (Anfragen, Dauer, Reihen, Bytes, Schlüssel), nie Preise. Aufruf: `pnpm exec tsx scripts/probe-usd.ts [ausgabe.json]`.
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openDatabase, closeDatabase } from '../src/core/db/client';
import { runMigrations } from '../src/core/db/migrate';
import { catalogGame, catalogItem, catalogPriceKey } from '../src/core/db/schema/catalog';
import { instanceMeta } from '../src/core/db/schema/meta';
import type { CatalogRecord } from '../src/core/catalog/records';
import type { GameModule, LoaderContext } from '../src/core/modules/game-module';
import type { SourceModule } from '../src/core/modules/source-module';
import { gameModules } from '../src/core/modules/games';
import { tcgcsv } from '../modules/sources/tcgcsv';
import { withGuideFile } from '../src/core/pricing/guide-file';
import { requestBudget, type RequestBudget } from '../src/core/pricing/source-requests';
import { syncPrices } from '../src/core/pricing/import';
import { setPriceProfileSync } from '../src/core/pricing/visibility';
import { runInTransaction } from '../src/core/db/tx';

const agent = 'Packbinder/0.1.0';
type Row = { externalId: string; fields: Record<string, number | null> };

/** Ein vollständiger TCGCSV-Abruf eines Spiels; zählt Anfragen und Bytes, hält die Zeilen nur im Speicher. */
async function fetchGuide(game: GameModule, budget: RequestBudget) {
  let requests = 0; let bytes = 0;
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    requests++; const response = await fetch(input, init);
    const body = await response.arrayBuffer(); bytes += body.byteLength;
    return new Response(body, { status: response.status, headers: response.headers });
  }) as typeof fetch;
  const rows: Row[] = []; const started = performance.now();
  await withGuideFile(tcgcsv, { signal: new AbortController().signal, version: '0.1.0', fetchImpl, budget }, async ctx => {
    for await (const row of tcgcsv.priceGuide!(ctx, game.manifest.sources.tcgcsv)) rows.push(row);
  });
  return { rows, requests, downloadBytes: bytes, elapsedMs: Math.round(performance.now() - started) };
}

/** Denselben Strom ohne Netz über `syncPrices` in eine Wegwerf-Instanz mit Profil Pro und TCGCSV an; Größe der Preisdatei. */
async function importPro(game: GameModule, rows: Row[]) {
  const dir = await mkdtemp(join(tmpdir(), 'packbinder-usd-probe-')); const db = await openDatabase(dir);
  try {
    await runMigrations(db, { migrationsDir: resolve('drizzle') });
    const now = new Date(); const gameId = game.manifest.id;
    const keys = [...new Set(rows.map(r => r.externalId))];
    runInTransaction(db, tx => {
      tx.insert(catalogGame).values({ id: gameId, kind: game.manifest.kind, enabled: true, updatedAt: now.toISOString() }).run();
      tx.insert(instanceMeta).values({ key: 'source:tcgcsv:enabled', value: 'true' }).run();
      setPriceProfileSync(tx, 'pro');
      // Ein synthetisches Objekt je Schlüssel: Pro speichert jede Reihe aktiver Objekte (Spec §2), so misst die Datei alle USD-Reihen.
      for (let i = 0; i < keys.length; i += 500) {
        const chunk = keys.slice(i, i + 500);
        tx.insert(catalogItem).values(chunk.map((_, n) => ({ id: `l_usd_${i + n}`, gameId, kind: 'sealed' as const, nameEn: 'Synthetic', slug: `synthetic-${i + n}`, nameSearch: 'synthetic',
          category: 'other', languages: ['en'], fieldOrigin: {}, createdAt: now.toISOString(), updatedAt: now.toISOString() }))).run();
        tx.insert(catalogPriceKey).values(chunk.map((externalId, n) => ({ itemId: `l_usd_${i + n}`, variant: '', source: 'tcgcsv', externalId, field: 'marketPrice' }))).run();
      }
    });
    // Ohne `priceGuideVersion`: der Probelauf lädt immer, der Datenstand wurde oben schon abgefragt.
    const { priceGuideVersion: _version, ...module } = tcgcsv; void _version;
    const replay: SourceModule = { ...module, async *priceGuide() { yield* rows; } };
    const started = performance.now();
    const result = await syncPrices({ db, gameId, now, signal: new AbortController().signal, sources: [replay] });
    const info = result.sources.tcgcsv; if (info.status !== 'ok') throw Error(info.error ?? info.status);
    const file = join(dir, 'prices', `${gameId}.sqlite`);
    return { series: keys.length, stored: info.stored, importMs: Math.round(performance.now() - started), fileBytes: (await stat(file)).size };
  } finally { await closeDatabase(db); await rm(dir, { recursive: true, force: true }); }
}

async function json(url: string): Promise<unknown> {
  const response = await fetch(url, { headers: { 'User-Agent': agent } });
  if (!response.ok) throw Error(`${url}: ${response.status}`);
  return response.json();
}

/** Katalog-Lader mit echten Abrufen; `filter` darf eine Liste kürzen (ein Set). Zählt Anfragen je Host. */
async function loadCatalog(game: GameModule, filter?: (url: string, data: unknown) => unknown) {
  const calls: Record<string, number> = {}; const records: CatalogRecord[] = [];
  const ctx: LoaderContext = {
    async fetchJson(_source, url) { const host = new URL(url).hostname; calls[host] = (calls[host] ?? 0) + 1; const data = await json(url); return filter ? filter(url, data) : data; },
    known: { setState: async () => null, setsToRefresh: async () => [] }, signal: new AbortController().signal, log() {},
  };
  for await (const record of game.load(ctx)) records.push(record);
  return { records, calls };
}

/** Zuordnung: TCGCSV-Schlüssel der Katalogquelle, davon im Abruf vorhanden, und Schlüssel an mehr als einem Objekt (mehrdeutig). */
function mapping(records: CatalogRecord[], guide: Set<string>) {
  const owners = new Map<string, Set<number>>(); let objects = 0;
  records.forEach((record, i) => {
    if (!('priceKeys' in record)) return; objects++;
    for (const key of record.priceKeys ?? []) if (key.source === 'tcgcsv') (owners.get(key.externalId) ?? owners.set(key.externalId, new Set()).get(key.externalId)!).add(i);
  });
  const keys = [...owners.keys()];
  return { objects, objectsWithUsd: new Set([...owners.values()].flatMap(s => [...s])).size, keys: keys.length, inGuide: keys.filter(k => guide.has(k)).length,
    ambiguous: [...owners.values()].filter(s => s.size > 1).length };
}

async function main() {
  const output = process.argv[2] ?? '/tmp/packbinder-usd-probe.json';
  const games = Object.fromEntries(['magic', 'pokemon', 'lorcana'].map(id => [id, gameModules().find(g => g.manifest.id === id)!]));
  // Budget wie im Betrieb (gleitende 24 Stunden, 10.000 Anfragen) in einer eigenen Wegwerf-Hauptdatei für alle drei Spiele.
  const budgetDir = await mkdtemp(join(tmpdir(), 'packbinder-usd-budget-')); const budgetDb = await openDatabase(budgetDir);
  await runMigrations(budgetDb, { migrationsDir: resolve('drizzle') });
  const report: Record<string, unknown> = { recordedAt: new Date().toISOString(), profile: 'pro', note: 'Nur Zahlen, keine Preise. Größe = Preisdatei mit allen USD-Reihen am ersten Tag.' };
  for (const [id, game] of Object.entries(games)) {
    const guide = await fetchGuide(game, requestBudget(budgetDb, tcgcsv));
    const keys = new Set(guide.rows.map(r => r.externalId));
    const withPrice = guide.rows.filter(r => r.fields.marketPrice !== null && r.fields.marketPrice !== undefined).length;
    const pro = await importPro(game, guide.rows);
    const entry: Record<string, unknown> = { categoryId: game.manifest.sources.tcgcsv.categoryId, requests: guide.requests, downloadBytes: guide.downloadBytes, fetchMs: guide.elapsedMs,
      rows: guide.rows.length, keys: keys.size, rowsWithMarketPrice: withPrice, subTypes: [...new Set(guide.rows.map(r => r.externalId.split(':')[1]))].sort(), ...pro };
    if (id === 'lorcana') {
      // Der ganze Lorcana-Katalog ist eine Datei je Sprache plus die Cardmarket-Listen; Feld `externalLinks.tcgPlayerId` live.
      const catalog = await loadCatalog(game);
      entry.catalog = { scope: 'ganzer Katalog', calls: catalog.calls, ...mapping(catalog.records, keys) };
    } else if (id === 'magic') {
      // Ein Set (Kaldheim, wie die Aufzeichnung): SetList gekürzt, dann die Set-Datei; Felder `identifiers.tcgplayer(Etched)ProductId`.
      const catalog = await loadCatalog(game, (url, data) => url.endsWith('/SetList.json') ? { ...(data as object), data: (data as { data: { code: string }[] }).data.filter(s => s.code === 'KHM') } : data);
      entry.catalog = { scope: 'ein Set (KHM)', calls: catalog.calls, ...mapping(catalog.records, keys) };
    } else {
      // Eine Karte (Base Set, Glurak): Feld `thirdParty.tcgplayer` an der Karte bzw. an `variants_detailed`.
      const card = await json('https://api.tcgdex.net/v2/en/cards/base1-4') as { thirdParty?: Record<string, unknown>; variants_detailed?: { type: string; thirdParty?: Record<string, unknown> }[] };
      const ids = [card.thirdParty?.tcgplayer, ...(card.variants_detailed ?? []).map(v => v.thirdParty?.tcgplayer)].filter(v => v !== undefined).map(String);
      entry.catalog = { scope: 'eine Karte (base1-4)', calls: { 'api.tcgdex.net': 1 }, thirdPartyKeys: Object.keys(card.thirdParty ?? {}),
        variantThirdPartyKeys: [...new Set((card.variants_detailed ?? []).flatMap(v => Object.keys(v.thirdParty ?? {})))], tcgplayerIds: ids.length,
        inGuide: [...new Set(ids)].filter(pid => [...keys].some(k => k.startsWith(`${pid}:`))).length };
    }
    report[id] = entry;
    console.log(JSON.stringify({ [id]: entry }));
  }
  await writeFile(output, JSON.stringify(report, null, 2) + '\n');
  await closeDatabase(budgetDb); await rm(budgetDir, { recursive: true, force: true });
}
void main().catch(e => { console.error(e); process.exitCode = 1; });
