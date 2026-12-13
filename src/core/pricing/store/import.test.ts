import { join } from 'node:path';
import Database from 'better-sqlite3';
import { expect, test } from 'vitest';
import { priceViews } from '../../../../tests/helpers/price-file';
import { useCleanup, useTmpDir } from '../../../../tests/helpers/tmp';
import { openPriceFileWrite, type PriceDb } from '../../db/prices/file';
import { beginImport, priceMinor, recordImportFailure, type ScopeEntry } from './import';
const tmp = useTmpDir(); const cleanup = useCleanup();
const S = 'demo-source';
function file(): { db: PriceDb; dir: string } { const dir = join(tmp(), 'prices'); const db = priceViews(openPriceFileWrite(dir, 'demo-game')); cleanup(() => db.close()); return { db, dir }; }
type Row = { externalId: string; fields: Record<string, unknown> };
function run(db: PriceDb, day: string, rows: Row[], scope: ScopeEntry[] = [{ externalId: 'a', field: 'trend' }]) {
  const job = beginImport(db, { source: S, scope });
  for (const row of rows) job.add(row.externalId, row.fields);
  return job.commit({ day, now: new Date(`${day}T06:41:00Z`), dataCreatedAt: `${day}T02:00:00Z` });
}
const all = (db: PriceDb, table: string, columns = '*') => (db.prepare(`SELECT ${columns} FROM ${table}`).all() as object[]).sort((a, b) => { const x = JSON.stringify(Object.values(a)), y = JSON.stringify(Object.values(b)); return x < y ? -1 : x > y ? 1 : 0; });
const values = (db: PriceDb) => all(db, 'v_value', 'external_id, field, valid_from, value_minor');
// Alles außer Zeitstempeln des Abrufs: das fachliche Tagesergebnis.
function state(db: PriceDb) {
  return { value: all(db, 'v_value'), current: all(db, 'v_current'), coverage: all(db, 'v_coverage'), admitted: all(db, 'v_admitted'),
    runs: all(db, 'import_run', 'source, day, status, data_created_at, error_code'), stage: all(db, 'import_stage') };
}

test('source values become minor units; missing, null, zero and garbage are no price', () => {
  expect([12.34, 0.1 + 0.2, 1, 0, -1, null, undefined, '5', Number.NaN, 1e20].map(priceMinor)).toEqual([1234, 30, 100, null, null, null, null, null, null, null]);
});

test('rows only on change: initial point, unchanged days without rows, changed day with a row', () => {
  const { db } = file();
  run(db, '2026-10-20', [{ externalId: 'a', fields: { trend: 1 } }, { externalId: 'unused', fields: { trend: 40 } }]);
  run(db, '2026-10-21', [{ externalId: 'a', fields: { trend: 1 } }]);
  const result = run(db, '2026-10-22', [{ externalId: 'a', fields: { trend: 1.2 } }]);
  expect(values(db)).toEqual([{ external_id: 'a', field: 'trend', valid_from: '2026-10-20', value_minor: 100 }, { external_id: 'a', field: 'trend', valid_from: '2026-10-22', value_minor: 120 }]);
  // Zulassungen nur als Abweichung vom Rohwert; ohne Ausreißerprüfung (Teil 1) entsteht keine Zeile.
  expect(all(db, 'v_admitted')).toEqual([]);
  expect(all(db, 'v_current', 'external_id, field, currency, value_minor, valid_from')).toEqual([{ external_id: 'a', field: 'trend', currency: 'EUR', value_minor: 120, valid_from: '2026-10-22' }]);
  expect(all(db, 'v_coverage', 'external_id, from_day, to_day')).toEqual([{ external_id: 'a', from_day: '2026-10-20', to_day: null }]);
  expect(all(db, 'import_run', 'day, status, data_created_at, error_code')).toEqual(['20', '21', '22'].map(d => ({ day: `2026-10-${d}`, status: 'ok', data_created_at: `2026-10-${d}T02:00:00Z`, error_code: null })));
  expect(result).toEqual({ stored: 1, changed: 1, opened: 0, closed: 0 });
  expect(all(db, 'import_stage')).toEqual([]);
});

test('field missing, null or zero ends validity with NULL; a missing product ends all its series', () => {
  const { db } = file(); const scope = [{ externalId: 'a', field: 'trend' }, { externalId: 'a', field: 'trend-foil' }, { externalId: 'b', field: 'trend' }];
  run(db, '2026-10-20', [{ externalId: 'a', fields: { trend: 1, 'trend-foil': 2 } }, { externalId: 'b', fields: { trend: 3 } }], scope);
  run(db, '2026-10-21', [{ externalId: 'a', fields: { trend: 0 } }, { externalId: 'b', fields: { trend: null } }], scope);
  run(db, '2026-10-22', [{ externalId: 'b', fields: { trend: 3 } }], scope);
  run(db, '2026-10-23', [], scope);
  expect(values(db).filter(v => (v as { valid_from: string }).valid_from > '2026-10-20')).toEqual([
    { external_id: 'a', field: 'trend', valid_from: '2026-10-21', value_minor: null },
    { external_id: 'a', field: 'trend-foil', valid_from: '2026-10-21', value_minor: null },
    { external_id: 'b', field: 'trend', valid_from: '2026-10-21', value_minor: null },
    { external_id: 'b', field: 'trend', valid_from: '2026-10-22', value_minor: 300 },
    { external_id: 'b', field: 'trend', valid_from: '2026-10-23', value_minor: null },
  ]);
});

test('leaving the scope closes the period; re-entry with the same price writes a new initial point', () => {
  const { db } = file(); const price = [{ externalId: 'a', fields: { trend: 5 } }];
  run(db, '2026-10-20', price); run(db, '2026-10-21', price, []);
  const back = run(db, '2026-10-23', price);
  expect(all(db, 'v_coverage', 'external_id, from_day, to_day')).toEqual([{ external_id: 'a', from_day: '2026-10-20', to_day: '2026-10-21' }, { external_id: 'a', from_day: '2026-10-23', to_day: null }]);
  expect(values(db).map(v => (v as { valid_from: string }).valid_from)).toEqual(['2026-10-20', '2026-10-23']);
  expect(back).toMatchObject({ opened: 1, closed: 0 });
});

test('reference fields only keep the current value, never history', () => {
  const { db } = file(); const scope = [{ externalId: 'a', field: 'trend' }, { externalId: 'a', field: 'avg30', history: false }];
  run(db, '2026-10-20', [{ externalId: 'a', fields: { trend: 1, avg30: 2 } }], scope);
  run(db, '2026-10-21', [{ externalId: 'a', fields: { trend: 1, avg30: 3 } }], scope);
  expect(all(db, 'v_current', 'field, value_minor, valid_from')).toEqual([{ field: 'avg30', value_minor: 300, valid_from: '2026-10-21' }, { field: 'trend', value_minor: 100, valid_from: '2026-10-20' }]);
  for (const table of ['v_value', 'v_coverage']) expect(all(db, table, 'field')).toEqual([{ field: 'trend' }]);
  expect(all(db, 'v_admitted')).toEqual([]);
});

test('a repeated import on the same day equals one single import of the last result', () => {
  const day1 = [{ externalId: 'a', fields: { trend: 1 } }, { externalId: 'b', fields: { trend: 2 } }];
  const scope = [{ externalId: 'a', field: 'trend' }, { externalId: 'b', field: 'trend' }, { externalId: 'c', field: 'trend' }];
  const first = file().db; const single = file().db;
  for (const db of [first, single]) run(db, '2026-10-20', day1, scope.slice(0, 2));
  // Erster Lauf am 21.: a ändert sich, b fällt aus dem Umfang, c tritt ein. Zweiter Lauf: alles wie am 20., c wieder draußen.
  run(first, '2026-10-21', [{ externalId: 'a', fields: { trend: 9 } }, { externalId: 'c', fields: { trend: 3 } }], [scope[0], scope[2]]);
  for (const db of [first, single]) run(db, '2026-10-21', day1, scope.slice(0, 2));
  expect(state(first)).toEqual(state(single));
  expect(values(first)).toHaveLength(2);
});

test('a failed retry keeps the published ok of the day; off replaces it; failure before any ok is recorded', () => {
  const { db } = file(); run(db, '2026-10-20', [{ externalId: 'a', fields: { trend: 1 } }]);
  const before = state(db);
  recordImportFailure(db, { source: S, day: '2026-10-20', now: new Date('2026-10-20T07:00:00Z'), status: 'error', error: 'synthetic outage' });
  expect(all(db, 'import_run', 'day, status, data_created_at, error_code')).toEqual([{ day: '2026-10-20', status: 'ok', data_created_at: '2026-10-20T02:00:00Z', error_code: 'synthetic outage' }]);
  expect({ ...state(db), runs: before.runs }).toEqual(before);
  recordImportFailure(db, { source: S, day: '2026-10-21', now: new Date('2026-10-21T07:00:00Z'), status: 'error', error: 'x'.repeat(500) });
  recordImportFailure(db, { source: S, day: '2026-10-20', now: new Date('2026-10-20T08:00:00Z'), status: 'off', error: null });
  expect(all(db, 'import_run', 'day, status, length(error_code) AS n')).toEqual([{ day: '2026-10-20', status: 'off', n: null }, { day: '2026-10-21', status: 'error', n: 200 }]);
  // Ein späterer erfolgreicher Abruf löscht den Fehler des Tages.
  run(db, '2026-10-21', [{ externalId: 'a', fields: { trend: 1 } }]);
  expect(all(db, 'import_run', 'day, status, error_code')).toContainEqual({ day: '2026-10-21', status: 'ok', error_code: null });
});

test('abort while preparing changes nothing published; the next run starts from a clean stage', async () => {
  const { db } = file(); run(db, '2026-10-20', [{ externalId: 'a', fields: { trend: 1 } }]);
  const before = state(db);
  const job = beginImport(db, { source: S, scope: Array.from({ length: 5000 }, (_, n) => ({ externalId: n ? `x${n}` : 'a', field: 'trend' })) });
  for (let n = 0; n < 4500; n++) job.add(`x${n}`, { trend: 2 });
  // Abbruch: commit wird nie erreicht.
  expect({ ...state(db), stage: [] }).toEqual(before);
  expect(all(db, 'import_stage').length).toBeGreaterThan(0);
  run(db, '2026-10-21', [{ externalId: 'a', fields: { trend: 1 } }]);
  expect(all(db, 'v_current', 'external_id')).toEqual([{ external_id: 'a' }]);
});

test('full disk during the takeover rolls back completely; readers never see a partial state', () => {
  const { db, dir } = file(); const scope = Array.from({ length: 3000 }, (_, n) => ({ externalId: `id${n}`, field: 'trend' }));
  run(db, '2026-10-20', scope.map(s => ({ externalId: s.externalId, fields: { trend: 1 } })), scope);
  const before = state(db);
  const reader = new Database(join(dir, 'demo-game.sqlite'), { readonly: true }); cleanup(() => reader.close());
  const count = priceViews(reader).prepare("SELECT count(*) FROM v_value WHERE valid_from = '2026-10-21'").pluck();
  const job = beginImport(db, { source: S, scope });
  for (const s of scope) job.add(s.externalId, { trend: 2 });
  db.pragma(`max_page_count = ${db.pragma('page_count', { simple: true }) as number}`);
  expect(() => job.commit({ day: '2026-10-21', now: new Date('2026-10-21T06:41:00Z'), dataCreatedAt: null })).toThrow(/full/i);
  db.pragma('max_page_count = 1073741823');
  expect({ ...state(db), stage: [] }).toEqual(before);
  // Ein Leser in einer laufenden Lesetransaktion sieht bis zum Ende den alten Stand vollständig, danach den neuen vollständig.
  reader.exec('BEGIN'); expect(count.get()).toBe(0);
  run(db, '2026-10-21', scope.map(s => ({ externalId: s.externalId, fields: { trend: 2 } })), scope);
  expect(count.get()).toBe(0); reader.exec('COMMIT'); expect(count.get()).toBe(3000);
});

test('an import for a day before the latest published day is refused', () => {
  const { db } = file(); run(db, '2026-10-21', [{ externalId: 'a', fields: { trend: 1 } }]);
  expect(() => run(db, '2026-10-20', [{ externalId: 'a', fields: { trend: 2 } }])).toThrow(/2026-10-21/);
  expect(values(db)).toHaveLength(1);
});
