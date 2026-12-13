import { join, resolve } from 'node:path';
import { expect, test } from 'vitest';
import { useCleanup, useTmpDir } from '../../../../tests/helpers/tmp';
import { closeDatabase, openDatabase, type Db } from '../../db/client';
import { runMigrations } from '../../db/migrate';
import { openPriceFileWrite, pricesDirFor, type PriceDb } from '../../db/prices/file';
import { beginImport, recordImportFailure, type ScopeEntry } from './import';
import { markGlobalMigrated } from './markers';
import { withPriceRead } from './read';
const tmp = useTmpDir(); const cleanup = useCleanup();
const S = 'demo-source'; const key = { gameId: 'demo-game', source: S, externalId: 'a', field: 'trend' };
async function setup(): Promise<{ main: Db; file: PriceDb }> {
  const main = await openDatabase(tmp()); cleanup(() => closeDatabase(main));
  await runMigrations(main, { migrationsDir: resolve('drizzle') }); markGlobalMigrated(main, new Date());
  const file = openPriceFileWrite(pricesDirFor(main), 'demo-game'); cleanup(() => file.close());
  return { main, file };
}
function run(db: PriceDb, day: string, trend: number | null, scope: ScopeEntry[] = [{ externalId: 'a', field: 'trend' }, { externalId: 'b', field: 'trend' }]) {
  const job = beginImport(db, { source: S, scope }); job.add('a', { trend }); job.add('b', { trend });
  job.commit({ day, now: new Date(`${day}T06:41:00Z`), dataCreatedAt: null });
}
const fail = (db: PriceDb, day: string, status: 'error' | 'off' = 'error') => recordImportFailure(db, { source: S, day, now: new Date(`${day}T07:00:00Z`), status, error: status === 'error' ? 'synthetic' : null });
const at = (main: Db, day: string, maxAgeDays = 7, k = key) => withPriceRead(main, { day, maxAgeDays }, read => read.admitted(k));

test('ok day gives its value; a value unchanged for 100 days and confirmed today is fresh', async () => {
  const { main, file } = await setup(); run(file, '2026-07-01', 1.5);
  for (let n = 1; n <= 100; n++) run(file, new Date(Date.parse('2026-07-01') + n * 86400000).toISOString().slice(0, 10), 1.5);
  expect(at(main, '2026-10-09')).toEqual({ minor: 150, priceDay: '2026-10-09', hints: [] });
  expect(at(main, '2026-07-01')).toEqual({ minor: 150, priceDay: '2026-07-01', hints: [] });
});

test('error falls back to the latest ok within PRICE_MAX_AGE_DAYS, including the boundary day and zero', async () => {
  const { main, file } = await setup(); run(file, '2026-10-14', 2);
  for (const day of ['2026-10-15', '2026-10-21', '2026-10-22']) fail(file, day);
  expect(at(main, '2026-10-21')).toEqual({ minor: 200, priceDay: '2026-10-14', hints: ['fetch-failed'] });
  expect(at(main, '2026-10-22')).toEqual({ minor: null, priceDay: '2026-10-14', hints: ['stale'] });
  expect(at(main, '2026-10-15', 0)).toEqual({ minor: null, priceDay: '2026-10-14', hints: ['stale'] });
  expect(at(main, '2026-10-15', 1)).toMatchObject({ minor: 200, hints: ['fetch-failed'] });
});

test('a day without any run uses the latest ok by the same age rule, without a failure hint', async () => {
  const { main, file } = await setup(); run(file, '2026-10-14', 2);
  expect(at(main, '2026-10-15')).toEqual({ minor: 200, priceDay: '2026-10-14', hints: [] });
  expect(at(main, '2026-10-21')).toEqual({ minor: 200, priceDay: '2026-10-14', hints: [] });
  expect(at(main, '2026-10-22')).toEqual({ minor: null, priceDay: '2026-10-14', hints: ['stale'] });
  expect(at(main, '2026-10-13')).toEqual({ minor: null, priceDay: null, hints: [] });
});

test('off gives no value; a failed retry after ok keeps the value with a hint', async () => {
  const { main, file } = await setup(); run(file, '2026-10-20', 2); fail(file, '2026-10-20');
  expect(at(main, '2026-10-20')).toEqual({ minor: 200, priceDay: '2026-10-20', hints: ['fetch-failed'] });
  fail(file, '2026-10-21', 'off');
  expect(at(main, '2026-10-21')).toEqual({ minor: null, priceDay: '2026-10-21', hints: ['source-off'] });
});

test('NULL means no value; a value before an interruption never revives', async () => {
  const { main, file } = await setup(); const onlyB = [{ externalId: 'b', field: 'trend' }];
  run(file, '2026-10-20', 3); run(file, '2026-10-21', null);
  expect(at(main, '2026-10-21')).toMatchObject({ minor: null, priceDay: '2026-10-21' });
  run(file, '2026-10-22', 3); run(file, '2026-10-23', 3, onlyB); run(file, '2026-10-24', 3, onlyB);
  // a ist am 23. und 24. außerhalb des Umfangs: kein Wert, auch nicht der alte vom 22.
  expect(at(main, '2026-10-24')).toMatchObject({ minor: null, priceDay: '2026-10-24' });
  expect(at(main, '2026-10-22')).toMatchObject({ minor: 300 });
  run(file, '2026-10-25', 4);
  expect(withPriceRead(main, { day: '2026-10-25', maxAgeDays: 7 }, read => read.history(key))).toEqual({
    periods: [{ from: '2026-10-20', to: '2026-10-23' }, { from: '2026-10-25', to: null }],
    points: [{ day: '2026-10-20', minor: 300 }, { day: '2026-10-21', minor: null }, { day: '2026-10-22', minor: 300 }, { day: '2026-10-25', minor: 400 }], suspects: [],
  });
});

test('sums read the raw value unless an admission deviates for the state; display reads raw values', async () => {
  const { main, file } = await setup(); run(file, '2026-10-20', 3);
  const both = (day: string) => withPriceRead(main, { day, maxAgeDays: 7 }, read => [read.admitted(key).minor, read.raw(key).minor]);
  expect(both('2026-10-20')).toEqual([300, 300]);
  // Abweichende Zulassung am 20.10. (Teil 2: gehaltener Ausreißer); sie gilt, bis der Rohwert sich wieder ändert.
  file.prepare("INSERT INTO price_admitted (series_id, day, value_minor, reason) SELECT id, unixepoch('2026-10-20') / 86400, 250, 'held' FROM price_series WHERE external_id = 'a'").run();
  run(file, '2026-10-21', 3);
  expect([both('2026-10-20'), both('2026-10-21')]).toEqual([[250, 300], [250, 300]]);
  run(file, '2026-10-22', 4);
  expect(both('2026-10-22')).toEqual([400, 400]);
});

test('a commit between two series of one computation changes nothing (one read transaction per file)', async () => {
  const { main, file } = await setup(); run(file, '2026-10-20', 1);
  const seen = withPriceRead(main, { day: '2026-10-21', maxAgeDays: 7 }, read => {
    const first = read.admitted(key);
    run(file, '2026-10-21', 9);
    return [first, read.admitted({ ...key, externalId: 'b' }), withPriceRead(main, { day: '2026-10-21', maxAgeDays: 7 }, inner => inner.admitted(key))];
  });
  expect(seen.map(p => [p.minor, p.priceDay])).toEqual([[100, '2026-10-20'], [100, '2026-10-20'], [100, '2026-10-20']]);
  expect(at(main, '2026-10-21')).toMatchObject({ minor: 900, priceDay: '2026-10-21' });
});

test('a missing price file gives no value and never breaks the computation', async () => {
  const main = await openDatabase(tmp()); cleanup(() => closeDatabase(main));
  await runMigrations(main, { migrationsDir: resolve('drizzle') }); markGlobalMigrated(main, new Date());
  expect(at(main, '2026-10-21')).toEqual({ minor: null, priceDay: null, hints: [] });
  expect(withPriceRead(main, { day: '2026-10-21', maxAgeDays: 7 }, read => read.history(key))).toEqual({ periods: [], points: [], suspects: [] });
  expect(join(pricesDirFor(main), 'x')).toContain('prices');
});

// Gegenlesen PR #47, Befund 5: Maßgeblich ist der Abruf genau des Tages D; ohne ihn gilt der jüngste ok-Stand mit Altersregel,
// auch wenn dazwischen ein Tag „Quelle aus“ lag.
test('a day without a run after an off day falls back to the latest ok within PRICE_MAX_AGE_DAYS', async () => {
  const { main, file } = await setup(); run(file, '2026-10-20', 5); fail(file, '2026-10-21', 'off');
  expect(at(main, '2026-10-21')).toEqual({ minor: null, priceDay: '2026-10-21', hints: ['source-off'] });
  expect(at(main, '2026-10-22')).toEqual({ minor: 500, priceDay: '2026-10-20', hints: [] });
  expect(at(main, '2026-10-28')).toEqual({ minor: null, priceDay: '2026-10-20', hints: ['stale'] });
});

// Wert-Sortierung (Spec TCG-27): `currentMany` liest viele Reihen gebündelt und gleicht jedem einzelnen `current`, auch über 500 IDs,
// in Stapeln (bis 5.000 IDs) und als ein Lauf über alle Reihen (darüber), für NULL, unbekannte Reihen, einen Stand vor dem jüngsten ok-Tag, einen gescheiterten Abruf, „Quelle aus“ und eine fehlende Datei.
test('currentMany equals current read one by one, in every state', async () => {
  const { main, file } = await setup();
  const ids = Array.from({ length: 5200 }, (_, i) => `x${i}`);
  const scope = ids.map(externalId => ({ externalId, field: 'trend' }));
  const write = (day: string, factor: number) => {
    const job = beginImport(file, { source: S, scope });
    ids.forEach((id, i) => job.add(id, { trend: i % 9 === 0 ? null : (i + 1) * factor / 100 }));
    job.commit({ day, now: new Date(`${day}T06:41:00Z`), dataCreatedAt: null });
  };
  write('2026-10-20', 1); write('2026-10-22', 2);
  const compare = (day: string, field = 'trend') => withPriceRead(main, { day, maxAgeDays: 7 }, read => {
    let many = new Map<string, unknown>();
    for (const asked of [[...ids.slice(0, 620), 'unknown'], [...ids, 'unknown']]) {
      many = read.currentMany({ gameId: 'demo-game', source: S, field }, asked);
      expect([...many.keys()], day).toEqual(asked);
      for (const externalId of asked) expect(many.get(externalId), `${day} ${externalId}`).toEqual(read.current({ gameId: 'demo-game', source: S, externalId, field }));
    }
    return many as Map<string, { minor: number | null; hints: string[] }>;
  });
  expect(compare('2026-10-22').get('x5')).toEqual({ minor: 12, priceDay: '2026-10-22', hints: [] });
  expect(compare('2026-10-21').get('x5')?.minor).toBeNull();
  compare('2026-10-22', 'avg30');
  fail(file, '2026-10-23'); expect(compare('2026-10-23').get('x5')).toEqual({ minor: 12, priceDay: '2026-10-22', hints: ['fetch-failed'] });
  fail(file, '2026-10-24', 'off'); expect(compare('2026-10-24').get('x5')?.hints).toEqual(['source-off']);
  expect(compare('2026-11-30').get('x5')?.hints).toEqual(['stale']);
  const empty = await openDatabase(tmp()); cleanup(() => closeDatabase(empty));
  await runMigrations(empty, { migrationsDir: resolve('drizzle') }); markGlobalMigrated(empty, new Date());
  expect(withPriceRead(empty, { day: '2026-10-22', maxAgeDays: 7 }, read => read.currentMany({ gameId: 'demo-game', source: S, field: 'trend' }, ['x1']))).toEqual(new Map([['x1', { minor: null, priceDay: null, hints: [] }]]));
});
