import { archiveGapFirst, rememberArchiveGapFirst } from '../db/prices/archive';
import { dayNumber } from '../db/prices/day';
import { createHash } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import Database from 'better-sqlite3';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { expect, test } from 'vitest';
import { collectionDb } from '../../../tests/helpers/collection';
import { priceViews } from '../../../tests/helpers/price-file';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { addEntry } from '../collection/commands';
import { catalogPriceKey } from '../db/schema/catalog';
import { openPriceFileWrite, priceFilePath, pricesDirFor, type PriceDb } from '../db/prices/file';
import { readStatements } from '../db/prices/read';
import { importPriceArchiveGap, importPriceArchive, type PriceArchiveMapping } from './archive';
import { beginImport, recordImportFailure } from './store/import';
import { markGlobalMigrated } from './store/markers';
import { withPriceRead } from './store/read';
import { itemPriceHistory, setPriceProfileSync } from './visibility';
const tmp = useTmpDir(); const cleanup = useCleanup();

// Plan Umzug A1: allgemeiner Archiv-Import in die Preisdatei, nur synthetische Archive mit erfundenen IDs.
const S = 'demo-source';
// Art (Gruppe) nach `item_type`: Karten und Sealed haben getrennte Beobachtungstage (Entscheid Orchestrator zu Teil 2).
const mapping: PriceArchiveMapping = { gameId: 'demo-game', source: S, mapper: () => row =>
  row.source !== 'guide' ? { skip: 'other-source' } : { externalId: row.itemId, field: row.variant === 'holo' ? 'avg30' : 'trend', group: row.itemType } };
const HEADER = 'item_id,item_type,price,currency,source,price_type,variant,snapshot_date,recorded_at';
type Row = { id: string; price: number | string; day: string; time?: string; at?: string; source?: string; variant?: string; currency?: string; type?: string };
const line = (r: Row) => [r.id, r.type ?? 'catalog_card', r.price, r.currency ?? 'EUR', r.source ?? 'guide', 'fair', r.variant ?? 'normal',
  r.day ? `${r.day} ${r.time ?? '06:00:00'}+00` : '', r.at ?? `${r.day} 06:00:00.123+00`].join(',');
let files = 0;
function archive(rows: (Row | string)[], header = HEADER): string {
  const path = join(tmp(), `archive-${++files}.csv.gz`);
  writeFileSync(path, gzipSync([header, ...rows.map(r => typeof r === 'string' ? r : line(r))].join('\n') + '\n'));
  return path;
}
const NOW = new Date('2026-10-26T10:00:00Z');
function priceFile(name = 'prices'): { db: PriceDb; dir: string } {
  const dir = join(tmp(), name); const db = priceViews(openPriceFileWrite(dir, 'demo-game')); cleanup(() => db.close()); return { db, dir };
}
const run = (dir: string, file: string, opts: Partial<Parameters<typeof importPriceArchive>[1]> = {}) =>
  importPriceArchive(dir, { mapping, file, timezone: 'UTC', now: NOW, ...opts });
const sorted = (rows: unknown[]) => (rows as object[]).map(r => JSON.stringify(r)).sort().map(r => JSON.parse(r) as object);
const all = (db: PriceDb, sql: string) => sorted(db.prepare(sql).all());
const values = (db: PriceDb) => all(db, 'SELECT external_id, field, valid_from, value_minor FROM v_value');
const coverage = (db: PriceDb) => all(db, 'SELECT external_id, field, from_day, to_day FROM v_coverage');
// Das fachliche Ergebnis ohne Zeitpunkt und Prüfsumme des Imports.
function state(db: PriceDb) {
  return { value: values(db), coverage: coverage(db), current: all(db, 'SELECT * FROM v_current'), admitted: all(db, 'SELECT * FROM v_admitted'),
    suspect: all(db, 'SELECT * FROM v_suspect'), runs: all(db, 'SELECT * FROM import_run'), archive: all(db, 'SELECT source, last_day, status FROM price_archive') };
}
// Eigene Daten: alles außer Archivtagen und Archivgrenze, über Reihenschlüssel statt series_id verglichen.
function own(db: PriceDb, firstOwn: string) {
  return { value: values(db).filter(v => (v as { valid_from: string }).valid_from >= firstOwn), coverage: coverage(db).filter(c => (c as { from_day: string }).from_day >= firstOwn),
    current: all(db, 'SELECT * FROM v_current'), admitted: all(db, 'SELECT * FROM v_admitted'), suspect: all(db, 'SELECT * FROM v_suspect'),
    runs: all(db, 'SELECT source, day, status, published_at, data_created_at, error_code FROM import_run WHERE archive = 0') };
}
const outliers = { references: new Map([['trend', { base: 'avg30', confirm: null }]]), threshold: 0.5 };
function ownImport(db: PriceDb, day: string, rows: Record<string, { trend?: number | null; avg30?: number | null }>) {
  const scope = Object.keys(rows).flatMap(externalId => [{ externalId, field: 'trend' }, { externalId, field: 'avg30', history: false }]);
  const job = beginImport(db, { source: S, scope, outliers });
  for (const [externalId, fields] of Object.entries(rows)) job.add(externalId, fields);
  return job.commit({ day, now: new Date(`${day}T06:41:00Z`), dataCreatedAt: `${day}T02:00:00Z` });
}

test('archive days become change points; a series is covered on every observation day of its kind from its first point on', async () => {
  const { db, dir } = priceFile();
  const file = archive([
    ...[['01', 1], ['02', 1], ['03', 1.2], ['05', 1.2]].map(([d, price]) => ({ id: 'a', price, day: `2026-07-${d}` })),
    ...['01', '02', '03', '04', '05'].map(d => ({ id: 'b', price: 2, day: `2026-07-${d}` })),
    { id: 'c', price: 3, day: '2026-07-02', variant: 'holo' },
  ]);
  const result = await run(dir, file);
  expect(result).toEqual({ status: 'imported', game: 'demo-game', source: S, boundary: '2026-10-25', rows: 10, skipped: {}, points: 10, duplicates: 0,
    ownRunPoints: 0, days: 5, series: 3, written: { series: 3, changes: 4, periods: 3 } });
  // Fehlt ein Punkt an einem Beobachtungstag (a am 04.), gilt der letzte Wert fort: PKMN schreibt bei kleinen Änderungen keine Zeile.
  expect(values(db)).toEqual(sorted([
    { external_id: 'a', field: 'trend', valid_from: '2026-07-01', value_minor: 100 }, { external_id: 'a', field: 'trend', valid_from: '2026-07-03', value_minor: 120 },
    { external_id: 'b', field: 'trend', valid_from: '2026-07-01', value_minor: 200 }, { external_id: 'c', field: 'avg30', valid_from: '2026-07-02', value_minor: 300 },
  ]));
  expect(coverage(db)).toEqual(sorted([
    { external_id: 'a', field: 'trend', from_day: '2026-07-01', to_day: '2026-07-06' }, { external_id: 'b', field: 'trend', from_day: '2026-07-01', to_day: '2026-07-06' },
    { external_id: 'c', field: 'avg30', from_day: '2026-07-02', to_day: '2026-07-06' },
  ]));
  // Archivtage sind Abrufe mit Kennzeichen, veröffentlicht am Tag selbst; Ausreißer, aktuelle Werte und Staging bleiben leer.
  expect(all(db, 'SELECT * FROM import_run')).toEqual(['01', '02', '03', '04', '05'].map(d =>
    ({ source: S, day: `2026-07-${d}`, status: 'ok', published_at: `2026-07-${d}T23:59:59.999Z`, data_created_at: null, error_code: null, archive: 1 })));
  for (const table of ['price_current', 'price_admitted', 'price_suspect', 'import_stage']) expect(db.prepare(`SELECT count(*) FROM ${table}`).pluck().get()).toBe(0);
  expect(all(db, "SELECT source, date(last_day * 86400, 'unixepoch') AS last_day, status, cursor FROM price_archive")).toEqual([{ source: S, last_day: '2026-10-25', status: 'done', cursor: null }]);
  const q = readStatements(db); const key = { source: S, externalId: 'a', field: 'trend', currency: 'EUR' };
  expect(['2026-07-01', '2026-07-02', '2026-07-03', '2026-07-04', '2026-07-05'].map(d => q.valueAt('raw', key, d)?.value_minor ?? null)).toEqual([100, 100, 120, 120, 120]);
  expect(q.valueAt('raw', { ...key, externalId: 'c', field: 'avg30' }, '2026-07-01')).toBeUndefined();
});

// Entscheid Orchestrator (Teil 2, „so weit wie möglich“): abgedeckt ist jeder Tag, an dem das Archiv für dieselbe Art irgendeinen Punkt
// hat; Tage ganz ohne Archivpunkt bleiben Lücken (kein Abruf), Karten und Sealed haben getrennte Beobachtungstage.
test('a cheap series with two points ten observation days apart is one line; a day without any point is a gap; cards and sealed are observed separately', async () => {
  const { db, dir } = priceFile();
  const cardDays = ['01', '02', '03', '04', '05', '07', '08', '09', '10', '11', '12'];
  const result = await run(dir, archive([
    ...cardDays.map((d, i) => ({ id: 'busy', price: 3 + i / 100, day: `2026-07-${d}` })),
    { id: 'cheap', price: 1, day: '2026-07-01' }, { id: 'cheap', price: 2, day: '2026-07-12' },
    { id: 'box', price: 5, day: '2026-07-03', type: 'catalog' }, { id: 'box', price: 6, day: '2026-07-08', type: 'catalog' }, { id: 'lid', price: 9, day: '2026-07-14', type: 'catalog' },
  ]));
  expect(result).toMatchObject({ days: 12, points: 16, written: { series: 4, periods: 1 + 1 + 3 + 1 } });
  expect(all(db, 'SELECT day FROM import_run')).not.toContainEqual({ day: '2026-07-06' });
  expect(coverage(db).filter(c => (c as { external_id: string }).external_id === 'cheap')).toEqual([{ external_id: 'cheap', field: 'trend', from_day: '2026-07-01', to_day: '2026-07-14' }]);
  expect(values(db).filter(v => (v as { external_id: string }).external_id === 'cheap')).toEqual([
    { external_id: 'cheap', field: 'trend', valid_from: '2026-07-01', value_minor: 100 }, { external_id: 'cheap', field: 'trend', valid_from: '2026-07-12', value_minor: 200 }]);
  const q = readStatements(db); const cheap = { source: S, externalId: 'cheap', field: 'trend', currency: 'EUR' };
  expect(['2026-07-05', '2026-07-07', '2026-07-11', '2026-07-12'].map(d => q.valueAt('raw', cheap, d)?.value_minor ?? null)).toEqual([100, 100, 100, 200]);
  expect(q.okDays(S, '2026-07-01', '2026-07-15')).not.toContain('2026-07-06');
  // Sealed nur an Sealed-Tagen (03., 08., 14.); jeder neue Zeitraum beginnt mit dem fortgeschriebenen Wert, Kartentage brechen ihn.
  expect(coverage(db).filter(c => (c as { external_id: string }).external_id === 'box')).toEqual([
    { external_id: 'box', field: 'trend', from_day: '2026-07-03', to_day: '2026-07-04' }, { external_id: 'box', field: 'trend', from_day: '2026-07-08', to_day: '2026-07-09' },
    { external_id: 'box', field: 'trend', from_day: '2026-07-14', to_day: '2026-07-15' }]);
  expect(values(db).filter(v => (v as { external_id: string }).external_id === 'box').map(v => (v as { value_minor: number }).value_minor)).toEqual([500, 600, 600]);
  expect(q.valueAt('raw', { ...cheap, externalId: 'box' }, '2026-07-05')).toBeUndefined();
  // Karten enden vor dem reinen Sealed-Tag 14.
  expect(q.valueAt('raw', cheap, '2026-07-14')).toBeUndefined();
});

test('a point that only repeats its shadow field on the same day is dropped and counted; the series keeps its previous value', async () => {
  const { db, dir } = priceFile();
  const shadowed: PriceArchiveMapping = { ...mapping, shadows: [{ field: 'trend', shadow: 'avg30', reason: 'holo-substitute' }] };
  const result = await run(dir, archive([
    { id: 'a', price: 1, day: '2026-07-01' }, { id: 'a', price: 4, day: '2026-07-01', variant: 'holo' },
    { id: 'a', price: 4, day: '2026-07-02' }, { id: 'a', price: 4, day: '2026-07-02', variant: 'holo' },
    { id: 'b', price: 4, day: '2026-07-02' }, { id: 'b', price: 4, day: '2026-07-02', variant: 'holo' },
  ]), { mapping: shadowed });
  expect(result).toMatchObject({ points: 4, skipped: { 'holo-substitute': 2 } });
  expect(values(db).filter(v => (v as { field: string }).field === 'trend')).toEqual([{ external_id: 'a', field: 'trend', valid_from: '2026-07-01', value_minor: 100 }]);
});

test('unsorted rows, same-day duplicates and equal timestamps give the same result; the latest written point of a day wins', async () => {
  const plain = priceFile('plain'); const mixed = priceFile('mixed');
  await run(plain.dir, archive([{ id: 'a', price: 1, day: '2026-07-01' }, { id: 'a', price: 3, day: '2026-07-02' }, { id: 'b', price: 5, day: '2026-07-02' }]));
  const result = await run(mixed.dir, archive([
    { id: 'b', price: 4, day: '2026-07-02', at: '2026-07-02 06:00:00+00' }, { id: 'b', price: 5, day: '2026-07-02', at: '2026-07-02 06:00:00+00' },
    { id: 'a', price: 3, day: '2026-07-02', time: '05:00:00', at: '2026-07-02 09:00:00+00' }, { id: 'a', price: 2, day: '2026-07-02', time: '20:00:00', at: '2026-07-02 08:00:00+00' },
    { id: 'a', price: 1, day: '2026-07-01' },
  ]));
  expect([result.rows, result.points, result.duplicates]).toEqual([5, 3, 2]);
  expect(state(mixed.db)).toEqual(state(plain.db));
});

test('the day of a point is the calendar day in the instance time zone', async () => {
  const { db, dir } = priceFile();
  await run(dir, archive([{ id: 'a', price: 1, day: '2026-07-01', time: '22:30:00' }]), { timezone: 'Europe/Berlin' });
  expect(values(db)).toEqual([{ external_id: 'a', field: 'trend', valid_from: '2026-07-02', value_minor: 100 }]);
});

test('the boundary is the day before the first own successful fetch, permanent, and own run days stay untouched', async () => {
  const { db, dir } = priceFile();
  recordImportFailure(db, { source: S, day: '2026-10-10', now: new Date('2026-10-10T06:41:00Z'), status: 'error', error: 'HTTP_500' });
  ownImport(db, '2026-10-20', { a: { trend: 7 } });
  const result = await run(dir, archive(['09', '10', '19', '20', '21'].map(d => ({ id: 'a', price: 5, day: `2026-10-${d}` }))));
  expect(result).toMatchObject({ boundary: '2026-10-19', rows: 5, skipped: { 'after-boundary': 2 }, points: 2, ownRunPoints: 1, days: 2 });
  expect(all(db, 'SELECT day, status, archive FROM import_run')).toEqual(sorted([
    { day: '2026-10-09', status: 'ok', archive: 1 }, { day: '2026-10-10', status: 'error', archive: 0 }, { day: '2026-10-19', status: 'ok', archive: 1 }, { day: '2026-10-20', status: 'ok', archive: 0 }]));
  // Das Archiv überspringt den eigenen Fehltag: ein Zeitraum über die aufeinanderfolgenden Archivtage 09 und 19.
  expect(coverage(db)).toEqual(sorted([{ external_id: 'a', field: 'trend', from_day: '2026-10-09', to_day: '2026-10-20' }, { external_id: 'a', field: 'trend', from_day: '2026-10-20', to_day: null }]));
  // Ohne eigenen Abruf: Tag vor dem Import (Tag in der Zeitzone der Instanz).
  const fresh = priceFile('fresh');
  expect((await run(fresh.dir, archive([{ id: 'a', price: 5, day: '2026-10-25' }, { id: 'a', price: 5, day: '2026-10-26' }]))).boundary).toBe('2026-10-25');
});

// Gegenlesen Codex (high): ein erster eigener Erfolg, den derselbe Tag später als `off` überschreibt, begrenzt das Archiv trotzdem;
// kein Archivzeitraum überlappt einen eigenen Zeitraum. Ablauf genau ok → off → Archivimport → nächster Abruf.
test('a first own success later overwritten by off still bounds the archive: read value stays 700, no extra own change point', async () => {
  const withArchive = priceFile('archive'); const control = priceFile('control');
  for (const { db } of [withArchive, control]) {
    ownImport(db, '2026-10-20', { a: { trend: 7, avg30: 7 } });
    recordImportFailure(db, { source: S, day: '2026-10-20', now: new Date('2026-10-20T09:00:00Z'), status: 'off', error: null });
  }
  const result = await run(withArchive.dir, archive([{ id: 'a', price: 2, day: '2026-10-19' }, { id: 'a', price: 2, day: '2026-10-21' }]));
  expect(result).toMatchObject({ boundary: '2026-10-19', skipped: { 'after-boundary': 1 }, points: 1 });
  const key = { source: S, externalId: 'a', field: 'trend', currency: 'EUR' };
  expect(readStatements(withArchive.db).valueAt('raw', key, '2026-10-21')?.value_minor).toBe(700);
  for (const { db } of [withArchive, control]) ownImport(db, '2026-10-26', { a: { trend: 7, avg30: 7 } });
  expect(own(withArchive.db, '2026-10-20')).toEqual(own(control.db, '2026-10-20'));
  expect(values(withArchive.db).filter(v => (v as { valid_from: string }).valid_from >= '2026-10-20')).toEqual([{ external_id: 'a', field: 'trend', valid_from: '2026-10-20', value_minor: 700 }]);
  for (const day of ['2026-10-21', '2026-10-26']) expect(readStatements(withArchive.db).valueAt('raw', key, day)?.value_minor).toBe(700);
});

test('the first own success is kept permanently; own periods and values bound the archive even without a remaining ok run', async () => {
  const kept = priceFile('kept');
  ownImport(kept.db, '2026-10-20', { a: { trend: 7 } });
  recordImportFailure(kept.db, { source: S, day: '2026-10-20', now: new Date('2026-10-20T09:00:00Z'), status: 'off', error: null });
  kept.db.exec('DELETE FROM price_value; DELETE FROM price_coverage; DELETE FROM price_current');
  expect((await run(kept.dir, archive([{ id: 'a', price: 2, day: '2026-10-21' }]))).status).toBe('empty');
  // Datei ohne gemerkten Erfolg (etwa vor dieser Version geschrieben): der eigene Zeitraum begrenzt.
  const legacy = priceFile('legacy');
  ownImport(legacy.db, '2026-10-20', { a: { trend: 7 } });
  legacy.db.exec("DELETE FROM import_run; DELETE FROM meta WHERE key LIKE 'source:%'");
  expect((await run(legacy.dir, archive([{ id: 'b', price: 2, day: '2026-10-19' }, { id: 'b', price: 2, day: '2026-10-21' }]))).boundary).toBe('2026-10-19');
});

test('writing refuses an archive period that would overlap an own period', async () => {
  const { db, dir } = priceFile(); const file = archive(['a', 'b'].flatMap(id => ['01', '02', '03'].map(d => ({ id, price: 1, day: `2026-07-${d}` }))));
  await expect(run(dir, file, { batchSeries: 1, onBatch: () => { throw new Error('abort'); } })).rejects.toThrow('abort');
  const id = db.prepare("INSERT INTO price_series (source, external_id, field, currency) VALUES (?, 'b', 'trend', 'EUR') RETURNING id").pluck().get(S) as number;
  db.prepare('INSERT INTO price_coverage (series_id, from_day, to_day) VALUES (?, ?, NULL)').run(id, Date.parse('2026-07-02') / 86_400_000);
  await expect(run(dir, file)).rejects.toMatchObject({ code: 'ARCHIVE_OVERLAP' });
  expect(coverage(db).filter(c => (c as { external_id: string }).external_id === 'b')).toEqual([{ external_id: 'b', field: 'trend', from_day: '2026-07-02', to_day: null }]);
});

// Gegenlesen Codex (low): die Vorprüfung liest nur; ohne übernehmbaren Punkt entsteht keine Datei und keine wird umgebaut.
test('an empty archive neither creates nor upgrades a price file', async () => {
  const none = join(tmp(), 'prices');
  expect((await run(none, archive([{ id: 'a', price: 1, day: '2026-07-01', source: 'other' }]))).status).toBe('empty');
  expect(existsSync(priceFilePath(none, 'demo-game'))).toBe(false);
  const { db, dir } = priceFile('v3'); ownImport(db, '2026-10-20', { a: { trend: 1 } });
  db.exec("ALTER TABLE import_run DROP COLUMN archive; DROP TABLE price_archive; UPDATE meta SET value = '3' WHERE key = 'schema_version'");
  const version = () => { const raw = new Database(priceFilePath(dir, 'demo-game'), { readonly: true }); try { return raw.prepare("SELECT value FROM meta WHERE key = 'schema_version'").pluck().get(); } finally { raw.close(); } };
  expect((await run(dir, archive([{ id: 'a', price: 1, day: '2026-07-01', source: 'other' }]))).status).toBe('empty');
  expect(version()).toBe('3');
  expect((await run(dir, archive([{ id: 'a', price: 1, day: '2026-07-01' }]))).status).toBe('imported');
  expect(version()).toBe('4');
});

test('own fetches, current values, own periods, runs and outlier marks are unchanged after the import and after the next regular fetch', async () => {
  const withArchive = priceFile('archive'); const control = priceFile('control');
  for (const { db } of [withArchive, control]) {
    ownImport(db, '2026-10-20', { a: { trend: 1, avg30: 1 }, b: { trend: 2, avg30: 2 } });
    ownImport(db, '2026-10-21', { a: { trend: 10, avg30: 1 }, b: { trend: null, avg30: 2 } });
  }
  const before = own(withArchive.db, '2026-10-20');
  expect(before.suspect).toHaveLength(1); expect(before.admitted).toHaveLength(1);
  await run(withArchive.dir, archive([...['10-17', '10-18', '10-19'].flatMap(d => [{ id: 'a', price: 3, day: `2026-${d}` }, { id: 'z', price: 4, day: `2026-${d}` }]), { id: 'b', price: 6, day: '2026-10-19' }]));
  expect(own(withArchive.db, '2026-10-20')).toEqual(before);
  expect(values(withArchive.db).length).toBeGreaterThan(values(control.db).length);
  for (const { db } of [withArchive, control]) {
    ownImport(db, '2026-10-22', { a: { trend: 3, avg30: 3 }, b: { trend: 2, avg30: 2 }, z: { trend: 4, avg30: 4 } });
    ownImport(db, '2026-10-22', { a: { trend: 30, avg30: 3 }, b: { trend: 2, avg30: 2 }, z: { trend: 5, avg30: 4 } });
  }
  expect(own(withArchive.db, '2026-10-20')).toEqual(own(control.db, '2026-10-20'));
});

// Die Archivzeiträume enden spätestens am Tag nach der Grenze; ist das der erste eigene Tag, darf dessen Wiederholung sie nicht öffnen.
test('a same-day retry of the first own day keeps archive periods closed', async () => {
  const withArchive = priceFile('archive'); const control = priceFile('control');
  await run(withArchive.dir, archive([{ id: 'a', price: 3, day: '2026-10-18' }, { id: 'a', price: 5, day: '2026-10-19' }]), { now: new Date('2026-10-20T05:00:00Z') });
  const archived = coverage(withArchive.db);
  expect(archived).toEqual([{ external_id: 'a', field: 'trend', from_day: '2026-10-18', to_day: '2026-10-20' }]);
  for (const { db } of [withArchive, control]) { ownImport(db, '2026-10-20', { a: { trend: 5, avg30: 5 } }); ownImport(db, '2026-10-20', { a: { trend: 5, avg30: 5 } }); }
  expect(own(withArchive.db, '2026-10-20')).toEqual(own(control.db, '2026-10-20'));
  expect(coverage(withArchive.db).filter(c => (c as { from_day: string }).from_day < '2026-10-20')).toEqual(archived);
});

test('an aborted import resumes without double points; completed files are idempotent and old rows in another file are skipped', async () => {
  const rows = ['a', 'b', 'c', 'd', 'e'].flatMap((id, n) => ['01', '02', '03'].map(d => ({ id, price: n + Number(d) / 10, day: `2026-07-${d}` })));
  const whole = priceFile('whole'); await run(whole.dir, archive(rows));
  const { db, dir } = priceFile('aborted'); const file = archive(rows);
  await expect(run(dir, file, { batchSeries: 2, onBatch: () => { throw new Error('abort'); } })).rejects.toThrow('abort');
  expect(all(db, 'SELECT status, cursor FROM price_archive')).toEqual([{ status: 'running', cursor: JSON.stringify(['b', 'trend']) }]);
  expect(values(db)).toHaveLength(2 * 3);
  await expect(run(dir, archive(rows.slice(1)))).rejects.toMatchObject({ code: 'ARCHIVE_OTHER_FILE' });
  expect((await run(dir, file, { batchSeries: 2 })).written).toEqual({ series: 3, changes: 9, periods: 3 });
  expect(state(db)).toEqual(state(whole.db));
  expect((await run(dir, file)).status).toBe('already-imported');
  expect(await run(dir, archive(rows.slice(1)))).toMatchObject({ status: 'empty', points: 0, skipped: { 'already-archived': rows.length - 1 } });
  expect(state(db)).toEqual(state(whole.db));
});

test('a dry run writes nothing and reports the same counts', async () => {
  const root = tmp(); const dir = join(root, 'prices'); const file = archive([{ id: 'a', price: 1, day: '2026-07-01' }, { id: 'a', price: 2, day: '2026-07-02' }, { id: 'x', price: 1, day: '2026-07-01', source: 'other' }]);
  const dry = await run(dir, file, { dryRun: true });
  expect(existsSync(join(dir, 'demo-game.sqlite'))).toBe(false);
  const db = priceViews(openPriceFileWrite(dir, 'demo-game')); cleanup(() => db.close()); ownImport(db, '2026-10-20', { a: { trend: 1 } }); const before = state(db);
  expect(await run(dir, file, { dryRun: true })).toEqual({ ...dry, boundary: '2026-10-19' });
  expect(state(db)).toEqual(before);
  expect(await run(dir, file)).toEqual({ ...dry, boundary: '2026-10-19', status: 'imported' });
  expect(dry).toMatchObject({ status: 'dry-run', rows: 3, skipped: { 'other-source': 1 }, points: 2, written: { series: 1, changes: 2, periods: 1 } });
});

test('invalid rows are counted and skipped; a wrong header or a field the source does not have stops before writing', async () => {
  const { db, dir } = priceFile();
  const result = await run(dir, archive([
    { id: 'a', price: 1, day: '2026-07-01' }, { id: 'a', price: 'abc', day: '2026-07-02' }, { id: 'a', price: 0, day: '2026-07-03' }, { id: 'a', price: -1, day: '2026-07-03' },
    { id: 'a', price: 1, day: '', at: '2026-07-02 06:00:00+00' }, { id: 'a', price: 1, day: '2026-07-04', currency: 'USD' }, { id: 'a', price: 1, day: '2026-07-05', source: 'other' },
    'only,three,columns', { id: 'a', price: 1, day: '2026-07-06', at: 'yesterday' }, line({ id: 'a', price: 1, day: '2026-07-07' }) + ',x',
  ]));
  expect(result).toMatchObject({ rows: 10, points: 1, skipped: { invalid: 4, 'no-price': 2, 'no-date': 1, currency: 1, 'other-source': 1 } });
  await expect(run(priceFile('header').dir, archive([line({ id: 'a', price: 1, day: '2026-07-01' })], 'item_id,price'))).rejects.toMatchObject({ code: 'ARCHIVE_HEADER' });
  const broken: PriceArchiveMapping = { ...mapping, mapper: () => row => ({ externalId: row.itemId, field: 'no-such-field' }) };
  const other = priceFile('other');
  await expect(run(other.dir, archive([{ id: 'a', price: 1, day: '2026-07-01' }]), { mapping: broken })).rejects.toMatchObject({ code: 'ARCHIVE_FIELD' });
  expect(other.db.prepare('SELECT count(*) FROM import_run').pluck().get()).toBe(0);
  // Eine Reihe gehört zu genau einer Art (Beobachtungstage); verschiedene Arten sind ein Fehler der Zuordnung.
  const mixed: PriceArchiveMapping = { ...mapping, mapper: () => row => ({ externalId: row.itemId, field: 'trend', group: row.itemType }) };
  await expect(run(other.dir, archive([{ id: 'a', price: 1, day: '2026-07-01' }, { id: 'a', price: 1, day: '2026-07-02', type: 'catalog' }]), { mapping: mixed })).rejects.toMatchObject({ code: 'ARCHIVE_GROUP' });
  expect(other.db.prepare('SELECT count(*) FROM import_run').pluck().get()).toBe(0);
  // Ohne einen einzigen Punkt bleibt die Datei unberührt, auch die Archivgrenze (ein falsches Archiv sperrt kein richtiges).
  const empty = await run(other.dir, archive([{ id: 'a', price: 1, day: '2026-07-01', source: 'other' }]));
  expect(empty.status).toBe('empty');
  expect(other.db.prepare('SELECT count(*) FROM price_archive').pluck().get()).toBe(0);
  expect(db.prepare('SELECT count(*) FROM price_archive').pluck().get()).toBe(1);
});

test('readers show archive days: withPriceRead and itemPriceHistory', async () => {
  const d = await collectionDb(tmp(), cleanup);
  d.db.delete(catalogPriceKey).run();
  d.db.insert(catalogPriceKey).values({ itemId: d.item.id, variant: 'plain', source: S, externalId: 'own-key', field: 'trend' }).run();
  markGlobalMigrated(d.db, new Date()); setPriceProfileSync(d.db, 'pro');
  const dir = pricesDirFor(d.db); const file = openPriceFileWrite(dir, d.item.gameId); cleanup(() => file.close());
  ownImport(file, '2026-10-20', { 'own-key': { trend: 4 } });
  await run(dir, archive([{ id: 'own-key', price: 1, day: '2026-10-17' }, { id: 'own-key', price: 2, day: '2026-10-18' }]));
  await addEntry(d.a, d.input);
  const key = { gameId: d.item.gameId, source: S, externalId: 'own-key', field: 'trend' };
  expect(['2026-10-17', '2026-10-18', '2026-10-19', '2026-10-20'].map(day => withPriceRead(d.db, { day, maxAgeDays: 7 }, read => read.raw(key).minor))).toEqual([100, 200, 200, 400]);
  const history = itemPriceHistory(d.a, d.item.id, 'plain', { now: new Date('2026-10-21T12:00:00Z') })!.series.find(s => s.externalId === 'own-key')!;
  expect(history.points).toEqual([{ day: '2026-10-17', minor: 100 }, { day: '2026-10-18', minor: 200 }, { day: '2026-10-20', minor: 400 }]);
  expect(history.okDays).toEqual(['2026-10-17', '2026-10-18', '2026-10-20']);
});

test('a follow-up file fills only days after the completed archive and resumes without changing old or own data', async () => {
  const { db, dir } = priceFile(); ownImport(db, '2026-10-23', { a: { trend: 7 } });
  await run(dir, archive(['a', 'b'].flatMap(id => ['16', '17'].map(d => ({ id, price: 1, day: `2026-10-${d}` })))));
  const oldValues = values(db); const oldCoverage = coverage(db); const beforeOwn = own(db, '2026-10-23');
  const next = archive(['a', 'b'].flatMap(id => ['16', '17', '18', '19', '20', '21', '22', '23'].map(d => ({ id, price: 9, day: `2026-10-${d}` }))));
  const dry = await run(dir, next, { dryRun: true });
  expect(dry).toMatchObject({ status: 'dry-run', boundary: '2026-10-22', points: 10, days: 5, skipped: { 'already-archived': 4, 'after-boundary': 2 } });
  expect(values(db)).toEqual(oldValues);
  await expect(run(dir, next, { batchSeries: 1, onBatch: () => { throw Error('abort follow-up'); } })).rejects.toThrow('abort follow-up');
  await expect(run(dir, archive([{ id: 'c', price: 1, day: '2026-10-22' }]))).rejects.toMatchObject({ code: 'ARCHIVE_OTHER_FILE' });
  expect(await run(dir, next, { batchSeries: 1 })).toMatchObject({ status: 'imported', points: 10, days: 5 });
  expect((await run(dir, next)).status).toBe('already-imported');
  expect(own(db, '2026-10-23')).toEqual(beforeOwn);
  expect(values(db).filter(v => (v as { valid_from: string }).valid_from < '2026-10-18')).toEqual(oldValues.filter(v => (v as { valid_from: string }).valid_from < '2026-10-18'));
  expect(coverage(db).filter(v => (v as { from_day: string }).from_day < '2026-10-18')).toEqual(oldCoverage.filter(v => (v as { from_day: string }).from_day < '2026-10-18'));
});

test('a read-only archive probe ignores an empty success marker and its empty ok days', async () => {
  const { db, dir } = priceFile();
  beginImport(db, { source: S, scope: [] }).commit({ day: '2026-10-01', now: new Date('2026-10-01T06:00Z'), dataCreatedAt: null, state: JSON.stringify({ version: 'old', scope: '0:0' }) });
  const file = archive([{ id: 'a', price: 1, day: '2026-10-01' }, { id: 'a', price: 2, day: '2026-10-24' }]);
  const result = await run(dir, file, { dryRun: true });
  expect(result).toMatchObject({ status: 'dry-run', boundary: '2026-10-25', points: 2, ownRunPoints: 0 });
  expect(db.prepare('SELECT value FROM meta WHERE key = ?').pluck().get(`source:${S}:first_ok`)).toBe('2026-10-01'); // dry run writes nothing
  expect(await run(dir, file)).toMatchObject({ status: 'imported', points: 2, ownRunPoints: 0 });
  expect(db.prepare('SELECT status,archive FROM import_run WHERE source = ? AND day = ?').get(S, '2026-10-01')).toEqual({ status: 'ok', archive: 1 });

});


test('after automatic cleanup the first genuine fetch, rather than old empty ok days, bounds the archive', async () => {
  const { db, dir } = priceFile();
  beginImport(db, { source: S, scope: [] }).commit({ day: '2026-10-01', now: new Date('2026-10-01T06:00Z'), dataCreatedAt: null, state: JSON.stringify({ version: 'old', scope: '0:0' }) });
  const writer = openPriceFileWrite(dir, 'demo-game'); ownImport(writer, '2026-10-24', { a: { trend: 7 } }); writer.close();
  const before = own(db, '2026-10-24');
  expect(await run(dir, archive(['01', '23', '24'].map(day => ({ id: 'a', price: 2, day: `2026-10-${day}` }))))).toMatchObject({ boundary: '2026-10-23', points: 2, skipped: { 'after-boundary': 1 } });
  expect(own(db, '2026-10-24')).toEqual(before);
  expect(db.prepare('SELECT value FROM meta WHERE key = ?').pluck().get(`source:${S}:first_ok`)).toBe('2026-10-24');
});
test('follow-up adds only new series on existing days, preserving old rows and runs; resume is identical', async () => {
  const initial = archive([{id:'card',price:1,day:'2026-03-10'},{id:'card',price:2,day:'2026-03-12'}]);
  const follow = archive([{id:'a-sealed',type:'sealed',price:5,day:'2026-03-10'}, {id:'a-sealed',type:'sealed',price:6,day:'2026-03-11'}, {id:'a-sealed',type:'sealed',price:7,day:'2026-03-12'}, {id:'a-sealed',type:'sealed',price:8,day:'2026-10-26'}, {id:'card',price:99,day:'2026-03-10'}, {id:'b-sealed',type:'sealed',price:8,day:'2026-03-10'}]);
  const {db,dir} = priceFile(); await run(dir,initial);
  const before = state(db); const result = await run(dir,follow);
  expect(result.skipped).toMatchObject({'no-run-day':1,'after-boundary':1,'already-archived':1});
  expect(values(db).filter(v => (v as {external_id:string}).external_id === 'card')).toEqual(before.value);
  expect(coverage(db).filter(v => (v as {external_id:string}).external_id === 'card')).toEqual(before.coverage);
  expect(all(db,"SELECT * FROM import_run WHERE day >= '2026-03-10'")).toEqual(before.runs);
  expect(values(db)).toContainEqual({external_id:'a-sealed',field:'trend',valid_from:'2026-03-10',value_minor:500});
  expect(values(db)).toContainEqual({external_id:'a-sealed',field:'trend',valid_from:'2026-03-12',value_minor:700});
  expect(coverage(db)).toContainEqual({external_id:'b-sealed',field:'trend',from_day:'2026-03-10',to_day:'2026-03-13'});
  const retry = priceFile('retry'); await run(retry.dir,initial);
  await expect(run(retry.dir,follow,{batchSeries:1,onBatch:() => {throw new Error('stop');}})).rejects.toThrow('stop');
  await run(retry.dir,follow,{batchSeries:1});
  expect(coverage(retry.db)).toContainEqual({external_id:'b-sealed',field:'trend',from_day:'2026-03-10',to_day:'2026-03-13'});
  expect(state(retry.db)).toEqual(state(db));
});
test('a sealed follow-up preserves stale card observations and closed archive coverage on own-day replay', async () => {
  const {db,dir} = priceFile();
  ownImport(db,'2026-10-26',{card:{trend:10},sealed:{trend:20}});
  await run(dir,archive([{id:'card',price:1,day:'2026-03-10'},{id:'other',type:'other',price:3,day:'2026-03-12'}]));
  const q = readStatements(db); const key = {source:S,externalId:'card',field:'trend',currency:'EUR'};
  const before = {latest:q.latestOk(S,'2026-03-11'),days:q.okDays(S,'2026-03-10','2026-03-12'),value:q.valueAt('raw',key,'2026-03-12')};
  expect(before.value).toBeUndefined();
  await run(dir,archive([{id:'sealed',type:'sealed',price:4,day:'2026-02-09'},{id:'sealed',type:'sealed',price:5,day:'2026-03-11'},{id:'sealed',type:'sealed',price:6,day:'2026-03-12'}]));
  expect({latest:q.latestOk(S,'2026-03-11'),days:q.okDays(S,'2026-03-10','2026-03-12'),value:q.valueAt('raw',key,'2026-03-12')}).toEqual(before);
  const archived = coverage(db).filter(c => (c as {from_day:string}).from_day < '2026-10-26');
  ownImport(db,'2026-10-26',{card:{trend:10},sealed:{trend:20}});
  expect(coverage(db).filter(c => (c as {from_day:string}).from_day < '2026-10-26')).toEqual(archived);
  expect(archived.every(c => (c as {to_day:string}).to_day <= '2026-10-26')).toBe(true);
});

// TCG-31: Lückenmodus, ausschließlich synthetische Reihen.
const gapRun = (dir: string, file: string, opts: Partial<Parameters<typeof importPriceArchive>[1]> = {}) =>
  importPriceArchiveGap(dir, { mapping, file, timezone: 'UTC', ...opts });
async function gapSetup() {
  const p = priceFile();
  ownImport(p.db, '2026-07-15', {card:{trend:10}});
  await run(p.dir, archive([{id:'box',type:'sealed',day:'2026-07-14',price:1} ]));
  ownImport(p.db, '2026-07-16', {card:{trend:10}});
  recordImportFailure(p.db, {source:S,day:'2026-07-17',now:new Date('2026-07-17T06:00:00Z'),status:'error',error:'TEST'});
  ownImport(p.db, '2026-07-18', {card:{trend:10}});
  ownImport(p.db, '2026-07-19', {card:{trend:10},box:{trend:20},box2:{trend:30}});
  ownImport(p.db, '2026-07-20', {card:{trend:10},box:{trend:21},box2:{trend:31},latest:{trend:40}});
  return p;
}
const gapFile = () => archive(['box','box2'].flatMap(id => ['14','15','16','17','18','19','20'].map(d => ({id,type:'sealed',day:`2026-07-${d}`,price:2}))));
function protectedGapState(db: PriceDb) {
  const targets = "SELECT id FROM price_series WHERE external_id IN ('box','box2')";
  const g = dayNumber('2026-07-14'); const f = dayNumber('2026-07-19');
  return createHash('sha256').update(JSON.stringify([
    ...['import_run','price_archive','meta','price_current','price_admitted','price_suspect'].map(t => all(db,t === 'meta' ? `SELECT * FROM meta WHERE key <> 'source:${S}:gap_first_own'` : `SELECT * FROM ${t}`)),
    all(db,`SELECT * FROM price_value WHERE series_id NOT IN (${targets}) OR day <= ${g} OR day >= ${f}`),
    all(db,`SELECT * FROM price_coverage WHERE series_id NOT IN (${targets}) OR from_day <= ${g} OR from_day >= ${f}`),
  ])).digest('hex');
}
test('gap fills only sealed series between G and first own F on ok days; preserves protected checksums and replays L safely', async () => {
  const {db,dir} = await gapSetup(); const before = protectedGapState(db);
  const file = archive([
    ...['14','15','16','17','18','19','20'].map(d => ({id:'box',type:'sealed',day:`2026-07-${d}`,price:2})),
    {id:'card',day:'2026-07-18',price:99}, {id:'latest',type:'sealed',day:'2026-07-18',price:99},
    {id:'missing',type:'sealed',day:'2026-07-18',price:99},
  ]);
  expect(await gapRun(dir,file)).toMatchObject({written:{series:1,changes:1,periods:1},skipped:{'gap-not-sealed':1,'gap-latest-day':1,'gap-no-own-day':1,'gap-outside':3,'no-run-day':1}});
  expect(protectedGapState(db)).toBe(before);
  expect(coverage(db)).toContainEqual({external_id:'box',field:'trend',from_day:'2026-07-15',to_day:'2026-07-19'});
  const filled = {values:values(db),coverage:coverage(db)};
  expect(await gapRun(dir,file)).toMatchObject({written:{series:0},skipped:{'gap-filled':7}});
  ownImport(db,'2026-07-20',{card:{trend:10},box:{trend:21},box2:{trend:31},latest:{trend:40}});
  expect({values:values(db),coverage:coverage(db)}).toEqual(filled);
  expect(all(db,"SELECT external_id,value_minor FROM v_current WHERE external_id = 'box' AND field = 'trend'")).toEqual([{external_id:'box',value_minor:2100}]);
});
test('gap series without a point on the last ok day extends to F and carries its last value', async () => {
  const {db,dir} = await gapSetup();
  const file = archive([{id:'box',type:'sealed',day:'2026-07-15',price:2}]);
  expect(await gapRun(dir,file)).toMatchObject({written:{series:1,changes:1,periods:1}});
  expect(coverage(db)).toContainEqual({external_id:'box',field:'trend',from_day:'2026-07-15',to_day:'2026-07-19'});
  const key = {source:S,externalId:'box',field:'trend',currency:'EUR'};
  expect(readStatements(db).valueAt('raw',key,'2026-07-18')?.value_minor).toBe(200);
  expect(await gapRun(dir,file)).toMatchObject({skipped:{'gap-filled':1},written:{series:0}});
  // Products absent from the first export can be filled from a later fetched export.
  expect(await gapRun(dir,archive([{id:'box2',type:'sealed',day:'2026-07-16',price:3}]))).toMatchObject({written:{series:1}});
  expect(coverage(db)).toContainEqual({external_id:'box2',field:'trend',from_day:'2026-07-16',to_day:'2026-07-19'});
});
test('gap ignores files with no accepted points without attempting an empty series write', async () => {
  const {db,dir} = await gapSetup(); const before = state(db);
  expect(await gapRun(dir,archive([{id:'box',type:'sealed',day:'2026-07-14',price:2}]))).toMatchObject({written:{series:0},skipped:{'gap-outside':1}});
  expect(state(db)).toEqual(before);
});
test('gap dry run writes nothing and rejects missing or running archive state', async () => {
  const {db,dir} = await gapSetup(); const before = protectedGapState(db); const whole = state(db); const meta = all(db,'SELECT * FROM meta');
  expect(await gapRun(dir,gapFile(),{dryRun:true})).toMatchObject({status:'dry-run',written:{series:2}});
  expect(protectedGapState(db)).toBe(before); expect(state(db)).toEqual(whole); expect(all(db,'SELECT * FROM meta')).toEqual(meta);
  db.prepare("UPDATE price_archive SET status = 'running'").run();
  await expect(gapRun(dir,gapFile())).rejects.toMatchObject({code:'ARCHIVE_GAP_STATE'});
  db.prepare('DELETE FROM price_archive').run();
  await expect(gapRun(dir,gapFile())).rejects.toMatchObject({code:'ARCHIVE_GAP_STATE'});
});
test('gap restart after a committed batch equals uninterrupted import without cursor writes', async () => {
  const a = await gapSetup(); const b = await gapSetup(); const file = gapFile();
  await gapRun(a.dir,file);
  await expect(gapRun(b.dir,file,{batchSeries:1,onBatch:()=>{throw Error('interrupt');}})).rejects.toThrow('interrupt');
  expect(await gapRun(b.dir,file)).toMatchObject({skipped:{'gap-filled':7},written:{series:1}});
  expect(state(b.db)).toEqual(state(a.db));
});

test('gap freezes F before coverage; existing F wins and resume after only meta write is safe', async () => {
  const {db,dir} = await gapSetup(); const file = gapFile();
  const first = dayNumber('2026-07-19');
  rememberArchiveGapFirst(db,S,{[JSON.stringify(['box','trend'])]:first});
  rememberArchiveGapFirst(db,S,{[JSON.stringify(['box','trend'])]:first - 1});
  expect(archiveGapFirst(db,S)[JSON.stringify(['box','trend'])]).toBe(first);
  expect(await gapRun(dir,file)).toMatchObject({written:{series:2}});
  expect(await gapRun(dir,file)).toMatchObject({skipped:{'gap-filled':14},written:{series:0}});
  expect(archiveGapFirst(db,S)).toEqual({[JSON.stringify(['box','trend'])]:first,[JSON.stringify(['box2','trend'])]:first});
});
