import { join } from 'node:path';
import { expect, test } from 'vitest';
import { priceViews } from '../../../../tests/helpers/price-file';
import { useCleanup, useTmpDir } from '../../../../tests/helpers/tmp';
import { openPriceFileWrite, type PriceDb } from '../../db/prices/file';
import { readStatements } from '../../db/prices/read';
import { withReferences } from '../references';
import { beginImport, recordImportFailure, recomputeAfterUpgrade } from './import';

// Spec Preise §5 (Entscheid Oliver 25.10.2026, ohne Gedächtnis) und §9 „Ausreißer“: über mehrere Importtage in einer echten
// Preisdatei. Jeder Tag wird nur aus Rohwert und Referenzen desselben Tages entschieden. Synthetische Zahlen in Euro.
const tmp = useTmpDir(); const cleanup = useCleanup();
const S = 'cardmarket';
const references = new Map([['trend', { base: 'avg30', confirm: 'avg7' }]]);
function file(): PriceDb { const db = priceViews(openPriceFileWrite(join(tmp(), 'prices'), 'demo-game')); cleanup(() => db.close()); return db; }
type Fields = { trend?: number | null; avg30?: number | null; avg7?: number | null };
function run(db: PriceDb, day: string, fields: Fields, threshold = 0.5) {
  const job = beginImport(db, { source: S, scope: withReferences([{ externalId: 'a', field: 'trend' }], references), outliers: { references, threshold } });
  job.add('a', fields);
  return job.commit({ day, now: new Date(`${day}T06:41:00Z`), dataCreatedAt: null });
}
const key = { source: S, externalId: 'a', field: 'trend', currency: 'EUR' };
const read = (db: PriceDb, day: string) => ({
  raw: readStatements(db).valueAt('raw', key, day)?.value_minor ?? null, admitted: readStatements(db).valueAt('admitted', key, day)?.value_minor ?? null,
});
const suspects = (db: PriceDb) => db.prepare('SELECT day, value_minor AS v, counted_minor AS counted, reference FROM v_suspect ORDER BY day').all();
const admittedRows = (db: PriceDb) => db.prepare('SELECT valid_from AS day, value_minor AS v, reason FROM v_admitted ORDER BY day').all();
const day = (n: number) => `2026-10-${String(n).padStart(2, '0')}`;
const normal = { trend: 1, avg30: 1, avg7: 1 };

test('a tenfold jump with barely risen avg7 stays held; every held day counts the average of that day', () => {
  const db = file();
  run(db, day(1), normal);
  run(db, day(2), { trend: 10, avg30: 1, avg7: 1.1 });
  expect(read(db, day(2))).toEqual({ raw: 1000, admitted: 110 });
  run(db, day(3), { trend: 10, avg30: 1.3, avg7: 2 });
  expect(read(db, day(2))).toEqual({ raw: 1000, admitted: 110 });
  expect(read(db, day(3))).toEqual({ raw: 1000, admitted: 200 });
  // Folgt avg7 dem Sprung (Abweichung höchstens T), zählt der Rohwert.
  run(db, day(4), { trend: 10, avg30: 2, avg7: 7 });
  expect(read(db, day(4))).toEqual({ raw: 1000, admitted: 1000 });
  expect(suspects(db)).toEqual([{ day: day(2), v: 1000, counted: 110, reference: 'avg7' }, { day: day(3), v: 1000, counted: 200, reference: 'avg7' }]);
  // Nur Abweichungen vom Rohwert: die gehaltenen Tage und das Ende ohne neue Rohwert-Zeile.
  expect(admittedRows(db)).toEqual([{ day: day(2), v: 110, reason: 'held' }, { day: day(3), v: 200, reason: 'held' }, { day: day(4), v: 1000, reason: 'raw' }]);
});

test('a diverging sequence 200, 400, 800 … is never counted', () => {
  const db = file(); run(db, day(1), normal);
  for (let n = 2; n <= 12; n++) run(db, day(n), { trend: 2 ** (n - 1), avg30: 1, avg7: 1 });
  for (let n = 2; n <= 12; n++) expect(read(db, day(n))).toEqual({ raw: 100 * 2 ** (n - 1), admitted: 100 });
  expect(suspects(db)).toHaveLength(11);
});

test('without avg7 the 30-day average is the reference; without both the value is unchecked', () => {
  const db = file();
  run(db, day(1), { trend: 10, avg30: 1, avg7: null });
  expect(read(db, day(1))).toEqual({ raw: 1000, admitted: 100 });
  expect(suspects(db)).toEqual([{ day: day(1), v: 1000, counted: 100, reference: 'avg30' }]);
  run(db, day(2), { trend: 10, avg30: null, avg7: 0 });
  expect(read(db, day(2))).toEqual({ raw: 1000, admitted: 1000 });
  expect(suspects(db)).toHaveLength(1);
});

test('below 10 cents nothing is held; NULL is no price and no mark', () => {
  const db = file();
  run(db, day(1), { trend: 0.09, avg30: 0.01, avg7: 0.01 });
  expect(read(db, day(1))).toEqual({ raw: 9, admitted: 9 });
  run(db, day(2), { trend: null, avg30: 1, avg7: 1 });
  expect(read(db, day(2))).toEqual({ raw: null, admitted: null });
  expect(suspects(db)).toEqual([]);
});

test('seven runs on the same day end exactly like a single run; a different rerun replaces the day', () => {
  const once = file(); const seven = file();
  for (const db of [once, seven]) run(db, day(1), normal);
  run(once, day(2), { trend: 10, avg30: 1, avg7: 1 });
  for (let n = 0; n < 7; n++) run(seven, day(2), { trend: 10, avg30: 1, avg7: 1 });
  const state = (db: PriceDb) => ({ suspects: suspects(db), admitted: admittedRows(db), read: read(db, day(2)) });
  expect(state(seven)).toEqual(state(once));
  run(seven, day(2), normal);
  expect(state(seven)).toEqual({ suspects: [], admitted: [], read: { raw: 100, admitted: 100 } });
});

test('a failed day changes nothing; the threshold acts from the next import', () => {
  const db = file();
  run(db, day(1), normal); run(db, day(2), { trend: 1.4, avg30: 1, avg7: 1 });
  expect(read(db, day(2))).toEqual({ raw: 140, admitted: 140 });
  recordImportFailure(db, { source: S, day: day(3), now: new Date(`${day(3)}T06:41:00Z`), status: 'error', error: 'synthetic outage' });
  run(db, day(4), { trend: 1.4, avg30: 1, avg7: 1 }, 0.2);
  expect(read(db, day(2))).toEqual({ raw: 140, admitted: 140 });
  expect(read(db, day(4))).toEqual({ raw: 140, admitted: 100 });
});

test('imports without outlier settings count every raw value', () => {
  const db = file();
  const job = beginImport(db, { source: S, scope: withReferences([{ externalId: 'a', field: 'trend' }], references) });
  job.add('a', { trend: 10, avg30: 1 }); job.commit({ day: day(1), now: new Date(), dataCreatedAt: null });
  expect(read(db, day(1))).toEqual({ raw: 1000, admitted: 1000 });
  expect(suspects(db)).toEqual([]);
});

// Dritte Nachbesserung (medium): eine befüllte Datei der Version 2 (Episoden-Logik) wird beim Umbau nicht pauschal geleert. Die
// Referenzen liegen nur für den jüngsten Abruf vor (`price_current`): dieser Tag wird zustandslos neu berechnet und gleicht einer
// frischen v3-Berechnung; ältere Tage behalten ihre gespeicherte Bewertung (Zulassung und Marke mit Referenz `v2`).
test('a filled version 2 file keeps older evaluations and recomputes the latest day statelessly', () => {
  const days: Fields[] = [normal, { trend: 10, avg30: 1, avg7: 1.2 }, normal, { trend: 10, avg30: 1, avg7: 1.1 }];
  const fresh = file(); days.forEach((f, n) => run(fresh, day(n + 1), f));
  const dir = join(tmp(), 'prices'); const old = priceViews(openPriceFileWrite(dir, 'demo-game'));
  days.forEach((f, n) => run(old, day(n + 1), f));
  // Zurück auf die Form von Version 2: Episodenzeilen, Zulassung des letzten zugelassenen Werts (1 €) an beiden Sprungtagen.
  const id = old.prepare("SELECT id FROM price_series WHERE field = 'trend'").pluck().get() as number;
  const n = (d: number) => Date.parse(`${day(d)}T00:00:00Z`) / 86_400_000;
  old.exec(`UPDATE meta SET value = '2' WHERE key = 'schema_version'; DROP TABLE price_suspect; DELETE FROM price_admitted;
    CREATE TABLE price_suspect (series_id INTEGER NOT NULL, day INTEGER NOT NULL, value_minor INTEGER, direction INTEGER NOT NULL, state TEXT NOT NULL, confirmed_on INTEGER, PRIMARY KEY (series_id, day)) WITHOUT ROWID;`);
  old.prepare('INSERT INTO price_suspect VALUES (?, ?, ?, 1, ?, NULL)').run(id, n(2), 1000, 'held');
  old.prepare('INSERT INTO price_suspect VALUES (?, ?, ?, 1, ?, NULL)').run(id, n(3), 100, 'expired');
  old.prepare('INSERT INTO price_suspect VALUES (?, ?, ?, 1, ?, NULL)').run(id, n(4), 1000, 'held');
  for (const d of [2, 4]) old.prepare("INSERT INTO price_admitted VALUES (?, ?, 100, 'held')").run(id, n(d));
  old.close();
  const upgraded = priceViews(openPriceFileWrite(dir, 'demo-game')); cleanup(() => upgraded.close());
  expect(recomputeAfterUpgrade(upgraded, [{ source: S, references }], 0.5)).toEqual({ [S]: day(4) });
  expect(recomputeAfterUpgrade(upgraded, [{ source: S, references }], 0.5)).toEqual({});
  // Jüngster Tag wie frisch berechnet; der ältere Sprungtag behält seine Zulassung (1 €) und wird eine Marke.
  expect(read(upgraded, day(4))).toEqual(read(fresh, day(4)));
  expect(suspects(upgraded).at(-1)).toEqual(suspects(fresh).at(-1));
  expect(read(upgraded, day(2))).toEqual({ raw: 1000, admitted: 100 });
  expect(suspects(upgraded)).toEqual([{ day: day(2), v: 1000, counted: 100, reference: 'v2' }, { day: day(4), v: 1000, counted: 110, reference: 'avg7' }]);
  expect(read(upgraded, day(3))).toEqual({ raw: 100, admitted: 100 });
});
