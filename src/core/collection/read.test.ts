import Database from 'better-sqlite3';
import { afterEach, expect, test, vi } from 'vitest';
import { collectionDb } from '../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import * as tx from '../db/tx';
import { priceAlerts, savePriceAlertSettings } from '../pricing/alerts';
import { collectionValue } from '../pricing/value';
import { snapshotAll } from '../pricing/snapshot';
import { addEntry } from './commands';
import { listEntryRows } from './repo/list';

const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => { vi.restoreAllMocks(); });

// #102: Bestand und Übersicht lesen in einer Lesetransaktion. Sie warten nicht auf einen Schreiber (vorher BEGIN IMMEDIATE: bis zu
// busy_timeout 5 s, dann DB_BUSY) und schreiben nichts (`query_only` würde jeden Schreibversuch abweisen).
test('the entry list and the overview neither wait for a writer nor write', async () => {
  const d = await collectionDb(tmp(), cleanup);
  await addEntry(d.a, d.input);
  await savePriceAlertSettings(d.a, { on: true, percent: 20, minMinor: 100 });
  const writer = new Database(d.db.$client.name); cleanup(() => writer.close());
  writer.pragma('busy_timeout = 0'); writer.prepare('BEGIN IMMEDIATE').run();
  d.db.$client.pragma('query_only = 1');
  try {
    const started = performance.now();
    expect((await listEntryRows(d.a, { kind: 'card' })).total).toBe(1);
    expect((await collectionValue(d.a)).byCurrency.EUR.entries).toHaveLength(1);
    expect((await priceAlerts(d.a, { today: '2026-10-22', timezone: 'UTC' })).on).toBe(true);
    expect(performance.now() - started).toBeLessThan(2_000);
  } finally { d.db.$client.pragma('query_only = 0'); writer.prepare('ROLLBACK').run(); }
});

// #102: Der Tagesstand bewertet lesend und schreibt danach kurz; ein am selben Tag wiederhergestellter Stand bleibt unberührt.
test('the daily snapshot values outside the write transaction', async () => {
  const d = await collectionDb(tmp(), cleanup);
  await addEntry(d.a, d.input);
  const real = tx.runInTransaction;
  let inWrite = false; let valuedInWrite = false;
  vi.spyOn(tx, 'runInTransaction').mockImplementation(((db, fn) => { inWrite = true; try { return real(db, fn); } finally { inWrite = false; } }) as typeof real);
  const values = await import('../userdata/instance/snapshot');
  const valued = values.snapshotValues;
  vi.spyOn(values, 'snapshotValues').mockImplementation((tx, userId, opts) => { if (inWrite) valuedInWrite = true; return valued(tx, userId, opts); });
  const result = await snapshotAll(new Date('2026-10-22T20:53Z'), { db: d.db, timezone: 'Europe/Berlin', signal: new AbortController().signal });
  expect(result.recorded).toBeGreaterThan(0);
  expect(valuedInWrite).toBe(false);
});
