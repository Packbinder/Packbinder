import { chmodSync, existsSync, openSync, readFileSync, writeFileSync, writeSync, closeSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { expect, test } from 'vitest';
import { useCleanup, useTmpDir } from '../../../../tests/helpers/tmp';
import { PriceFileBrokenError, PRICES_SCHEMA_VERSION, isBrokenPriceFile, pricesDirFor, openPriceFileRead, openPriceFileWrite, priceFilePath, quarantinePriceFile, readQuarantineHistory } from './file';
import { closePriceFiles, priceFiles } from './files';
const tmp = useTmpDir(); const cleanup = useCleanup();
function prices() { return join(tmp(), 'prices'); }

test('write connection creates the file with WAL, busy timeout, schema version and all tables', () => {
  const dir = prices(); const db = openPriceFileWrite(dir, 'demo-game'); cleanup(() => db.close());
  expect(existsSync(join(dir, 'demo-game.sqlite'))).toBe(true);
  expect(db.pragma('journal_mode', { simple: true })).toBe('wal');
  expect(db.pragma('busy_timeout', { simple: true })).toBe(5000);
  const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all() as { name: string }[]).map(t => t.name);
  expect(tables).toEqual(['import_run', 'import_stage', 'meta', 'price_admitted', 'price_archive', 'price_coverage', 'price_current', 'price_series', 'price_suspect', 'price_value']);
  // Schemaversion 4 (Umzug Teil 2): Archivkennzeichen am Abruf, Archivgrenze je Quelle.
  expect((db.pragma('table_info(import_run)') as { name: string; dflt_value: string | null }[]).find(c => c.name === 'archive')?.dflt_value).toBe('0');
  expect(db.prepare("SELECT value FROM meta WHERE key='schema_version'").pluck().get()).toBe(String(PRICES_SCHEMA_VERSION));
  expect(db.prepare("SELECT value FROM meta WHERE key='game'").pluck().get()).toBe('demo-game');
  // Reihe (Quelle, ID, Feld, Währung) einmal in price_series; Werte schlüsseln über series_id und Tageszahl (Spec §4.3).
  const pk = (table: string) => (db.pragma(`table_info(${table})`) as { name: string; pk: number }[]).filter(c => c.pk).sort((a, b) => a.pk - b.pk).map(c => c.name);
  expect(pk('price_value')).toEqual(['series_id', 'day']);
  expect(pk('price_admitted')).toEqual(['series_id', 'day']);
  expect(pk('price_current')).toEqual(['series_id']);
  expect(db.prepare("SELECT sql FROM sqlite_master WHERE name = 'price_series'").pluck().get()).toMatch(/UNIQUE \(source, external_id, field, currency\)/);
});

test('reopening keeps data and the schema version', () => {
  const dir = prices(); let db = openPriceFileWrite(dir, 'demo-game');
  db.prepare("INSERT INTO import_run (source, day, status, published_at) VALUES ('s', '2026-10-24', 'ok', 'now')").run(); db.prepare("INSERT INTO price_series (source,external_id,field,currency) VALUES ('s','synthetic','trend','EUR')").run(); db.close();
  db = openPriceFileWrite(dir, 'demo-game'); cleanup(() => db.close());
  expect(db.prepare('SELECT count(*) FROM import_run').pluck().get()).toBe(1);
});

test('game ids that are not plain module ids never become paths', () => {
  for (const id of ['../x', 'a/b', '', 'A', '.hidden']) expect(() => priceFilePath(prices(), id)).toThrow(/Spiel-ID/);
});

test('read connection is read-only, missing file gives null', () => {
  const dir = prices(); expect(openPriceFileRead(dir, 'demo-game')).toBeNull();
  openPriceFileWrite(dir, 'demo-game').close();
  const db = openPriceFileRead(dir, 'demo-game')!; cleanup(() => db.close());
  expect(db.readonly).toBe(true);
  expect(() => db.prepare("INSERT INTO meta VALUES ('x', 'y')").run()).toThrow(/readonly/);
});

test('newer schema version is refused without counting as damage', () => {
  const dir = prices(); const db = openPriceFileWrite(dir, 'demo-game');
  db.prepare("UPDATE meta SET value = '99' WHERE key = 'schema_version'").run(); db.close();
  let error: unknown; try { openPriceFileWrite(dir, 'demo-game'); } catch (e) { error = e; }
  expect((error as { code?: string }).code).toBe('PRICES_SCHEMA_NEWER'); expect(isBrokenPriceFile(error)).toBe(false);
  expect(openPriceFileRead(dir, 'demo-game')).toBeNull();
});

test('garbage header and failing integrity_check are damage', () => {
  const dir = prices(); openPriceFileWrite(dir, 'header').close();
  writeFileSync(join(dir, 'header.sqlite'), Buffer.alloc(8192, 7));
  expect(() => openPriceFileWrite(dir, 'header')).toThrow(PriceFileBrokenError);
  // Valid header, damaged table page: only integrity_check notices.
  const db = openPriceFileWrite(dir, 'page');
  const insert = db.prepare('INSERT INTO price_value (series_id, day, value_minor) VALUES (?, 20385, 1)');
  db.transaction(() => { for (let n = 0; n < 2000; n++) insert.run(n + 1); })(); db.pragma('wal_checkpoint(TRUNCATE)');
  const root = db.prepare("SELECT rootpage FROM sqlite_master WHERE name = 'price_value'").pluck().get() as number; db.close();
  const file = join(dir, 'page.sqlite'); const pageSize = readFileSync(file).readUInt16BE(16);
  const fd = openSync(file, 'r+'); writeSync(fd, Buffer.alloc(64, 0xff), 0, 64, (root - 1) * pageSize); closeSync(fd);
  let error: unknown; try { openPriceFileWrite(dir, 'page').close(); } catch (e) { error = e; }
  expect(error).toBeInstanceOf(PriceFileBrokenError);
});

test('SQLITE_BUSY, EACCES and a full disk are not damage', () => {
  for (const code of ['SQLITE_BUSY', 'SQLITE_BUSY_SNAPSHOT', 'SQLITE_CANTOPEN', 'SQLITE_READONLY', 'SQLITE_FULL', 'SQLITE_IOERR', 'EACCES', 'ENOSPC']) {
    expect(isBrokenPriceFile(Object.assign(new Error(code), { code }))).toBe(false);
  }
  for (const code of ['SQLITE_CORRUPT', 'SQLITE_NOTADB']) expect(isBrokenPriceFile(new Database.SqliteError(code, code))).toBe(true);
  const dir = prices(); openPriceFileWrite(dir, 'demo-game').close();
  chmodSync(join(dir, 'demo-game.sqlite'), 0o000); cleanup(() => chmodSync(join(dir, 'demo-game.sqlite'), 0o600));
  let error: unknown; try { openPriceFileWrite(dir, 'demo-game'); } catch (e) { error = e; }
  expect(error).toBeDefined(); expect(isBrokenPriceFile(error)).toBe(false);
});

test('a locked file is busy, not damaged', () => {
  const dir = prices(); openPriceFileWrite(dir, 'demo-game').close();
  const holder = new Database(join(dir, 'demo-game.sqlite')); cleanup(() => holder.close());
  holder.pragma('journal_mode = DELETE'); holder.pragma('locking_mode = EXCLUSIVE'); holder.exec('BEGIN EXCLUSIVE');
  let error: unknown; try { openPriceFileWrite(dir, 'demo-game', { busyTimeoutMs: 20 }); } catch (e) { error = e; }
  expect((error as { code?: string }).code).toMatch(/^SQLITE_BUSY/); expect(isBrokenPriceFile(error)).toBe(false);
});

test('quarantine moves file with -wal and -shm and the new file records the loss', () => {
  const dir = prices(); openPriceFileWrite(dir, 'demo-game').close();
  for (const suffix of ['', '-wal', '-shm']) writeFileSync(join(dir, `demo-game.sqlite${suffix}`), `synthetic${suffix}`);
  const moved = quarantinePriceFile(dir, 'demo-game', new Date('2026-10-24T05:06:07.890Z'));
  expect(moved).toBe(join(dir, 'quarantine', 'demo-game-2026-10-24T05-06-07-890Z.sqlite'));
  for (const suffix of ['', '-wal', '-shm']) {
    expect(readFileSync(`${moved}${suffix}`, 'utf8')).toBe(`synthetic${suffix}`); expect(existsSync(join(dir, `demo-game.sqlite${suffix}`))).toBe(false);
  }
  const db = openPriceFileWrite(dir, 'demo-game', { quarantined: { at: '2026-10-24T05:06:07.890Z', file: moved } }); cleanup(() => db.close());
  expect(readQuarantineHistory(db)).toEqual([{ at: '2026-10-24T05:06:07.890Z', file: 'quarantine/demo-game-2026-10-24T05-06-07-890Z.sqlite' }]);
});

test('file manager caches read connections, closes them on release and blocks until reacquire', () => {
  const dir = prices(); const files = priceFiles(dir); cleanup(() => closePriceFiles(dir));
  expect(files.read('demo-game')).toBeNull();
  openPriceFileWrite(dir, 'demo-game').close();
  const first = files.read('demo-game')!; expect(first.open).toBe(true); expect(files.read('demo-game')).toBe(first);
  expect(priceFiles(dir)).toBe(files);
  files.release('demo-game'); expect(first.open).toBe(false); expect(files.read('demo-game')).toBeNull();
  files.reacquire('demo-game'); const second = files.read('demo-game')!; expect(second.open).toBe(true); expect(second).not.toBe(first);
  closePriceFiles(dir); expect(second.open).toBe(false);
});

test('closing the main database closes the read connections of its price files', async () => {
  const { openDatabase, closeDatabase } = await import('../client');
  const dataDir = tmp(); const db = await openDatabase(dataDir); const dir = pricesDirFor(db);
  expect(dir).toBe(join(dataDir, 'prices'));
  openPriceFileWrite(dir, 'demo-game').close(); const read = priceFiles(dir).read('demo-game')!;
  await closeDatabase(db); expect(read.open).toBe(false);
});

// Entscheid Oliver 25.10.2026: Schema 3 (price_suspect ohne Episoden). Eine Datei aus Teil 1 (Version 2) baut der Worker um,
// ohne Verlauf zu verlieren; ein Leser öffnet sie bis dahin nicht.
test('a version 2 file is upgraded in place by the writer and keeps its history', () => {
  const dir = tmp(); openPriceFileWrite(dir, 'demo-game').close();
  const old = new Database(priceFilePath(dir, 'demo-game'));
  old.exec(`UPDATE meta SET value = '2' WHERE key = 'schema_version'; DROP TABLE price_suspect;
    CREATE TABLE price_suspect (series_id INTEGER NOT NULL, day INTEGER NOT NULL, value_minor INTEGER, direction INTEGER NOT NULL, state TEXT NOT NULL, confirmed_on INTEGER, PRIMARY KEY (series_id, day)) WITHOUT ROWID;
    INSERT INTO price_series (id, source, external_id, field, currency) VALUES (1, 's', 'a', 'trend', 'EUR');
    INSERT INTO price_value (series_id, day, value_minor) VALUES (1, 20000, 100);
    INSERT INTO price_suspect VALUES (1, 20000, 100, 1, 'held', NULL);`);
  old.close();
  expect(openPriceFileRead(dir, 'demo-game')).toBeNull();
  const db = openPriceFileWrite(dir, 'demo-game');
  expect(db.prepare("SELECT value FROM meta WHERE key='schema_version'").pluck().get()).toBe(String(PRICES_SCHEMA_VERSION));
  expect(db.prepare('SELECT series_id, day, value_minor FROM price_value').all()).toEqual([{ series_id: 1, day: 20000, value_minor: 100 }]);
  expect((db.pragma('table_info(price_suspect)') as { name: string }[]).map(c => c.name)).toEqual(['series_id', 'day', 'value_minor', 'counted_minor', 'reference']);
  // Die gehaltene Zeile bleibt als Marke mit dem damals gezählten Wert (ohne Zulassungszeile: der Rohwert) und der Referenz `v2`.
  expect(db.prepare('SELECT series_id, day, value_minor, counted_minor, reference FROM price_suspect').all()).toEqual([{ series_id: 1, day: 20000, value_minor: 100, counted_minor: 100, reference: 'v2' }]);
  expect(db.prepare("SELECT value FROM meta WHERE key = 'recompute_outliers'").pluck().get()).toBe('1');
  db.close();
  const reader = openPriceFileRead(dir, 'demo-game'); expect(reader).not.toBeNull(); reader!.close();
});

// Plan Umzug A1: Version 3 → 4 an Ort und Stelle, datenerhaltend. Ein Leser liest Version 3 weiter (er braucht nichts Neues),
// damit die App nach dem Update nicht bis zum nächsten Abruf ohne Preise (`broken`) dasteht.
test('a filled version 3 file stays readable and is upgraded in place to version 4 without changing its data', async () => {
  const { beginImport } = await import('../../pricing/store/import');
  const dir = tmp(); const db = openPriceFileWrite(dir, 'demo-game');
  for (const [day, trend] of [['2026-10-20', 1], ['2026-10-21', 2]] as const) {
    const job = beginImport(db, { source: 's', scope: [{ externalId: 'a', field: 'trend' }, { externalId: 'a', field: 'avg30', history: false }] });
    job.add('a', { trend, avg30: 1.5 }); job.commit({ day, now: new Date(`${day}T06:41:00Z`), dataCreatedAt: `${day}T02:00:00Z` });
  }
  db.prepare("INSERT INTO import_run (source, day, status, published_at, error_code) VALUES ('s', '2026-10-22', 'error', '2026-10-22T06:41:00Z', 'HTTP_500')").run();
  db.exec("ALTER TABLE import_run DROP COLUMN archive; DROP TABLE price_archive; UPDATE meta SET value = '3' WHERE key = 'schema_version'");
  const tables = ['price_series', 'price_value', 'price_current', 'price_coverage', 'price_admitted', 'price_suspect', 'import_run', 'meta'];
  const dump = (d: Database.Database) => Object.fromEntries(tables.map(t => [t, d.prepare(`SELECT * FROM ${t} ORDER BY 1, 2`).all()]));
  const before = dump(db); db.close();
  const reader = openPriceFileRead(dir, 'demo-game'); expect(reader).not.toBeNull(); reader!.close();
  const upgraded = openPriceFileWrite(dir, 'demo-game'); cleanup(() => upgraded.close());
  const after = dump(upgraded);
  expect(after.import_run).toEqual((before.import_run as object[]).map(r => ({ ...r, archive: 0 })));
  expect(after.meta).toEqual((before.meta as { key: string; value: string }[]).map(r => r.key === 'schema_version' ? { ...r, value: '4' } : r));
  for (const t of tables.filter(t => t !== 'import_run' && t !== 'meta')) expect(after[t]).toEqual(before[t]);
  expect(upgraded.prepare('SELECT count(*) FROM price_archive').pluck().get()).toBe(0);
  expect(upgraded.pragma('integrity_check', { simple: true })).toBe('ok');
  const again = openPriceFileRead(dir, 'demo-game'); expect(again).not.toBeNull(); again!.close();
});

test.each(['pokemon', 'magic', 'lorcana'])('%s writer repairs empty success markers while retaining genuine source data', gameId => {
  const dir = prices(); const old = openPriceFileWrite(dir, gameId);
  old.prepare("INSERT INTO meta (key,value) VALUES ('source:tcgcsv:first_ok','2026-10-28'), ('source:tcgcsv:state','{\"version\":\"old\",\"scope\":\"0:0\"}'), ('source:cardmarket:first_ok','2026-10-23')").run();
  old.prepare("INSERT INTO import_run (source,day,status,published_at,error_code) VALUES ('tcgcsv','2026-10-28','ok','2026-10-28',NULL), ('tcgcsv','2026-11-13','error','2026-11-13','PRICE_SCOPE_EMPTY'), ('cardmarket','2026-10-23','ok','2026-10-23',NULL)").run();
  const id = old.prepare("INSERT INTO price_series (source,external_id,field,currency) VALUES ('cardmarket','synthetic','trend','EUR') RETURNING id").pluck().get();
  old.prepare('INSERT INTO price_value (series_id,day,value_minor) VALUES (?,1,123)').run(id);
  old.close();
  const db = openPriceFileWrite(dir, gameId); cleanup(() => db.close());
  expect(db.prepare("SELECT value FROM meta WHERE key LIKE 'source:tcgcsv:%'").all()).toEqual([]);
  expect(db.prepare("SELECT * FROM import_run WHERE source='tcgcsv'").all()).toEqual([]);
  expect(db.prepare("SELECT value FROM meta WHERE key='source:cardmarket:first_ok'").pluck().get()).toBe('2026-10-23');
  expect(db.prepare('SELECT value_minor FROM price_value').pluck().get()).toBe(123);
});
