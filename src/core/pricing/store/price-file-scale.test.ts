import { mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { collectionDb } from '../../../../tests/helpers/collection';
import { moduleFixture } from '../../../../tests/helpers/catalog';
import { median, readList, SCALE_OUTLIERS, syntheticList } from '../../../../tests/helpers/price-data';
import { scaled } from '../../../../tests/helpers/time';
import { useCleanup, useTmpDir } from '../../../../tests/helpers/tmp';
import * as modules from '../../modules/games';
import { openPriceFileWrite, priceFilePath, pricesDirFor, type PriceDb } from '../../db/prices/file';
import { closePriceFiles } from '../../db/prices/files';
import { catalogItem, catalogPriceKey } from '../../db/schema/catalog';
import { collectionEntry } from '../../db/schema/collection';
import { collectionValue } from '../value';
import { beginImport } from './import';
import { markGlobalMigrated } from './markers';
import { withPriceRead } from './read';
const tmp = useTmpDir(); const cleanup = useCleanup(); afterEach(() => vi.restoreAllMocks());

// Messvertrag Plan Preise T1.7: ein Spiel mit 130.000 Produkten und 560.000 Reihen (200.000 Wertfeld-Reihen), 30 Tage,
// je Tag 33 % der Wertfeld- und 27 % der Referenzreihen geändert, NULL bei 0,5 %. Dazu 2.000 Posten in einem Konto.
const DAYS = 30; const PRODUCTS = 130_000; const SERIES = 560_000; const VALUE_SERIES = 200_000; const ENTRIES = 2_000;
const dayOf = (n: number) => new Date(Date.UTC(2026, 8, 1 + n - 1)).toISOString().slice(0, 10);

async function importDay(file: PriceDb, list: ReturnType<typeof syntheticList>, path: string, day: string) {
  const started = performance.now();
  const job = beginImport(file, { source: 'cardmarket', scope: list.scope(), outliers: SCALE_OUTLIERS });
  for await (const row of readList(path)) job.add(row.id, row.f);
  const result = job.commit({ day, now: new Date(`${day}T06:41:00Z`), dataCreatedAt: null });
  return { ms: performance.now() - started, ...result };
}
// Dateigröße nach wal_checkpoint(TRUNCATE): alle Tabellen, Staging leer (die Übernahme leert es).
function fileBytes(file: PriceDb, dir: string) {
  file.pragma('wal_checkpoint(TRUNCATE)');
  expect(file.prepare('SELECT count(*) FROM import_stage').pluck().get()).toBe(0);
  return statSync(priceFilePath(dir, 'demo-game')).size;
}
// Aufschlüsselung für den Bericht: Byte je Tabelle (dbstat) und freie Seiten (aus dem geleerten Staging).
function tableBytes(file: PriceDb) {
  const rows = file.prepare("SELECT name, sum(pgsize) AS bytes FROM dbstat WHERE name NOT LIKE 'sqlite_%' GROUP BY name ORDER BY name").all() as { name: string; bytes: number }[];
  const pageSize = file.pragma('page_size', { simple: true }) as number;
  return { ...Object.fromEntries(rows.map(r => [r.name, r.bytes])), freelist: (file.pragma('freelist_count', { simple: true }) as number) * pageSize };
}

test('30 days of 560000 series: file growth, import time and readers within the measurement contract', async () => {
  const c = await collectionDb(tmp(), cleanup);
  vi.spyOn(modules, 'gameModules').mockReturnValue([{ ...moduleFixture, manifest: { ...moduleFixture.manifest,
    variants: [...moduleFixture.manifest.variants, { id: 'foil', names: { de: 'Foil', en: 'Foil' } }],
    priceKeys: { plain: [{ source: 'cardmarket', field: 'trend' }], foil: [{ source: 'cardmarket', field: 'trend-foil' }] } } }]);
  markGlobalMigrated(c.db, new Date());
  // 2.000 Posten auf 2.000 Objekte, je Objekt die Preisreihe eines Produkts; jedes zweite Foil (Produkte mit trend-foil).
  const now = new Date().toISOString(); c.db.delete(catalogPriceKey).run();
  for (let n = 0; n < ENTRIES; n += 500) c.db.transaction(tx => {
    for (let i = n; i < n + 500; i++) {
      const product = String(1 + i * 31); const foil = i % 2 === 1;
      tx.insert(catalogItem).values({ ...c.item, id: `scale-${i}`, number: String(10_000 + i), numberKey: String(10_000 + i), slug: `scale-${i}`, variants: ['plain', 'foil'] }).run();
      tx.insert(catalogPriceKey).values({ itemId: `scale-${i}`, variant: foil ? 'foil' : 'plain', source: 'cardmarket', externalId: product, field: foil ? 'trend-foil' : 'trend' }).run();
      tx.insert(collectionEntry).values({ id: `scale-entry-${i}`, userId: 'a', itemId: `scale-${i}`, quantity: 1, language: 'en', variant: foil ? 'foil' : 'plain', condition: 'NM', createdAt: now, updatedAt: now, ownedSince: '2026-08-01T00:00:00.000Z' }).run();
    }
  });
  const dir = pricesDirFor(c.db); cleanup(() => closePriceFiles(dir));
  const file = openPriceFileWrite(dir, 'demo-game'); cleanup(() => file.close());
  const lists = join(tmp(), 'lists'); mkdirSync(lists);
  const list = syntheticList({ products: PRODUCTS, series: SERIES, valueSeries: VALUE_SERIES, seed: 20261024 });
  const runs: Awaited<ReturnType<typeof importDay>>[] = []; let day1 = 0; let integrityMs = 0; let tablesDay1 = {};
  for (let n = 1; n <= DAYS; n++) {
    const path = join(lists, `day-${n}.ndjson`); await list.writeDay(path, n);
    runs.push(await importDay(file, list, path, dayOf(n)));
    if (n === 1) { day1 = fileBytes(file, dir); tablesDay1 = tableBytes(file); }
  }
  const day30 = fileBytes(file, dir);
  // integrity_check vor dem Import (openPriceFileWrite prüft eine vorhandene Datei vollständig), gesondert gemessen.
  { const started = performance.now(); const check = file.pragma('integrity_check') as { integrity_check: string }[]; integrityMs = performance.now() - started; expect(check).toEqual([{ integrity_check: 'ok' }]); }
  const changeRows = runs.slice(1).map(r => r.changed); const changesPerDay = changeRows.reduce((a, b) => a + b, 0) / changeRows.length;
  const growthPerDay = (day30 - day1) / (DAYS - 1); const growthLimit = 1.5 * changesPerDay * 31;
  const importMedian = median(runs.slice(-3).map(r => r.ms));

  // Leser: warmer Cache, ein Aufwärmen, Median aus 5.
  const opts = { day: dayOf(DAYS), maxAgeDays: 7 };
  const timed = (fn: () => unknown) => { fn(); return median(Array.from({ length: 5 }, () => { const s = performance.now(); fn(); return performance.now() - s; })); };
  const history = () => withPriceRead(c.db, opts, read => [read.history({ gameId: 'demo-game', source: 'cardmarket', externalId: '32', field: 'trend' }), read.history({ gameId: 'demo-game', source: 'cardmarket', externalId: '32', field: 'trend-foil' })]);
  expect(history()[0].points.length).toBeGreaterThan(1);
  const historyMs = timed(history);
  const valueAt = new Date(`${dayOf(DAYS)}T12:00:00Z`);
  const value = await collectionValue(c.a, {}, { now: valueAt, timezone: 'UTC', maxAgeDays: 7 });
  expect(value.entries).toHaveLength(ENTRIES); expect(value.entries.filter(e => e.basis === 'market').length).toBeGreaterThan(ENTRIES * 0.98);
  const valueRuns: number[] = [];
  await collectionValue(c.a, {}, { now: valueAt, timezone: 'UTC', maxAgeDays: 7 });
  for (let n = 0; n < 5; n++) { const s = performance.now(); await collectionValue(c.a, {}, { now: valueAt, timezone: 'UTC', maxAgeDays: 7 }); valueRuns.push(performance.now() - s); }
  const valueMs = median(valueRuns);

  process.stdout.write(`${JSON.stringify({ phase: 'price-file-scale', products: PRODUCTS, series: SERIES, valueSeries: VALUE_SERIES, days: DAYS,
    bytesDay1: day1, bytesDay30: day30, growthPerDay: Math.round(growthPerDay), changeRowsPerDay: Math.round(changesPerDay), growthLimit: Math.round(growthLimit),
    bytesPerChangeRow: Math.round(growthPerDay / changesPerDay), importMedianMs: Math.round(importMedian), importMs: runs.map(r => Math.round(r.ms)), suspectsDay30: runs.at(-1)?.outliers,
    historyMedianMs: +historyMs.toFixed(2), valueMedianMs: +valueMs.toFixed(1), integrityCheckMs: Math.round(integrityMs),
    rowsDay30: Object.fromEntries(['price_series', 'price_value', 'price_current', 'price_coverage', 'price_admitted', 'price_suspect'].map(t => [t, file.prepare(`SELECT count(*) FROM ${t}`).pluck().get()])),
    tablesDay1, tablesDay30: tableBytes(file) })}\n`);
  expect(growthPerDay).toBeLessThanOrEqual(growthLimit);
  expect(importMedian).toBeLessThanOrEqual(scaled(60_000));
  expect(historyMs).toBeLessThanOrEqual(scaled(50));
  expect(valueMs).toBeLessThanOrEqual(scaled(300));
}, scaled(1_800_000));
