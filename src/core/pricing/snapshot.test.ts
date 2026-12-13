import { afterEach, expect, test, vi } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { collectionDb } from '../../../tests/helpers/collection';
import { addEntry, deleteEntry, updateEntry } from '../collection/commands';
import { snapshotAll, snapshotSeries } from './snapshot';
import * as values from './value';
import * as instanceSnapshot from '../userdata/instance/snapshot';
import { priceFetch, pricePoint, collectionSnapshot } from '../db/schema/pricing';
import { catalogPriceKey, catalogGame } from '../db/schema/catalog';
import { setSourceEnabled } from '../settings';
import { chartPoints } from '@/app/_lib/collection-view';
const tmp = useTmpDir(); const cleanup = useCleanup(); afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });
async function setup() {
  const c = await collectionDb(tmp(), cleanup);
  c.db.delete(catalogPriceKey).run(); c.db.insert(catalogPriceKey).values({ itemId: c.item.id, variant: 'plain', source: 'cardmarket', externalId: 'used', field: 'trend' }).run();
  c.db.insert(priceFetch).values({ source: 'cardmarket', gameId: 'demo-game', day: '2026-10-22', attemptedAt: 'now', status: 'ok' }).run();
  c.db.insert(pricePoint).values({ source: 'cardmarket', externalId: 'used', field: 'trend', currency: 'EUR', day: '2026-10-22', valueMinor: 500 }).run();
  const result = await addEntry(c.a, { ...c.input, quantity: 2, purchaseMinor: 200 }); if (!('entry' in result)) throw Error('missing entry');
  return { ...c, entry: result.entry, snap: (now: string) => snapshotAll(new Date(now), { db: c.db, timezone: 'Europe/Berlin', signal: new AbortController().signal }), series: (from = '2026-10-22', to = '2026-10-24') => snapshotSeries(c.a, { from, to }) };
}
test('three days give three points; later delete cannot change old days', async () => {
  const { snap, series, a, entry } = await setup();
  await snap('2026-10-22T20:53Z'); await snap('2026-10-23T20:53Z'); await snap('2026-10-24T20:53Z');
  expect((await series()).map(p => [p.day, p.valueMinor, p.costMinor])).toEqual([['2026-10-22', 1000, 400], ['2026-10-23', 1000, 400], ['2026-10-24', 1000, 400]]);
  await deleteEntry(a, entry.id); expect((await series()).map(p => p.valueMinor)).toEqual([1000, 1000, 1000]);
});
// Spec §12 Punkt 11: drei Tagesläufe ergeben im Wert-Graph drei Punkte je Konto, jedes mit den eigenen Summen.
test('three daily runs give the value graph three points per account, each with its own sums', async () => {
  const { a, b, input, snap } = await setup(); await addEntry(b, { ...input, quantity: 5, purchaseMinor: 300 });
  await snap('2026-10-22T20:53Z'); await snap('2026-10-23T20:53Z'); await snap('2026-10-24T20:53Z');
  const graph = async (ctx: typeof a) => chartPoints(await snapshotSeries(ctx, { from: '2026-10-22', to: '2026-10-24' })).map(p => [p.day, p.valueMinor, p.costMinor]);
  expect(await graph(a)).toEqual([['2026-10-22', 1000, 400], ['2026-10-23', 1000, 400], ['2026-10-24', 1000, 400]]);
  expect(await graph(b)).toEqual([['2026-10-22', 2500, 1500], ['2026-10-23', 2500, 1500], ['2026-10-24', 2500, 1500]]);
});
test('rerun replaces all job groups, including deleting the last group; restored day never overwritten', async () => {
  const { db, a, entry, snap, series } = await setup(); await snap('2026-10-22T06:00Z');
  await deleteEntry(a, entry.id); await snap('2026-10-22T20:53Z'); expect((await series())[0].valueMinor).toBeNull();
  expect(db.select().from(collectionSnapshot).all()).toEqual([]);
  db.insert(collectionSnapshot).values({ userId: a.userId, day: '2026-10-22', gameId: 'demo-game', kind: 'sealed', purchaseFallbackMinor: 321, costMinor: 123, pieces: 1, piecesWithoutValue: 0, sources: {}, priceDay: null, recordedAt: '2026-10-21T23:00Z', origin: 'restored', timezone: 'Pacific/Auckland', hint: [] }).run();
  await snap('2026-10-22T21:59Z'); expect((await series())[0]).toMatchObject({ valueMinor: 321, costMinor: 123 });
  expect(db.select().from(collectionSnapshot).get()).toMatchObject({ origin: 'restored', timezone: 'Pacific/Auckland', recordedAt: '2026-10-21T23:00Z' });
});
test('same-day late run replaces early amounts; missed days remain gaps and catch-up records only today', async () => {
  const { snap, series, a, entry } = await setup(); await snap('2026-10-22T06:00Z');
  await updateEntry(a, entry.id, { quantity: 3 }); await snap('2026-10-22T20:53Z'); await snap('2026-10-24T20:53Z');
  expect((await series()).map(p => [p.day, p.valueMinor, p.costMinor])).toEqual([['2026-10-22', 1500, 600], ['2026-10-23', null, null], ['2026-10-24', 1500, 600]]);
});
test('off source replaces old raw market with purchase of that day; zero purchase has no replacement', async () => {
  const { db, a, input, entry, snap, series } = await setup();
  await addEntry(a, { ...input, quantity: 3, purchaseMinor: 0 }); await addEntry(a, { ...input, quantity: 4 });
  await snap('2026-10-22T20:53Z'); const raw = db.select().from(collectionSnapshot).get()!;
  expect(raw.sources.cardmarket).toEqual({ market_minor: 4500, pieces: 9, purchase_minor: 400, pieces_without_purchase: 7 });
  await updateEntry(a, entry.id, { purchaseMinor: 999 }); await setSourceEnabled(a, 'cardmarket', false);
  expect((await series())[0]).toMatchObject({ valueMinor: 400, piecesWithoutValue: 7, market: {}, purchaseFallbackMinor: 400, priceDay: null });
  expect(db.select().from(collectionSnapshot).get()).toEqual(raw);
  await snap('2026-10-23T20:53Z'); expect((await series())[1]).toMatchObject({ valueMinor: 1998, piecesWithoutValue: 7, hints: ['source-off'] });
  await setSourceEnabled(a, 'cardmarket', true); expect((await series())[1].market).toEqual({});
});
test('fetch failure hint survives snapshot; disabled game is excluded without deleting its snapshots', async () => {
  const { db, snap, series } = await setup();
  db.insert(priceFetch).values({ source: 'cardmarket', gameId: 'demo-game', day: '2026-10-23', attemptedAt: 'now', status: 'error' }).run();
  await snap('2026-10-23T20:53Z'); expect((await series())[1]).toMatchObject({ valueMinor: 1000, hints: ['fetch-failed'], priceDay: '2026-10-22' });
  db.update(catalogGame).set({ enabled: false }).run(); expect((await series())[1].valueMinor).toBeNull(); expect(db.select().from(collectionSnapshot).all()).toHaveLength(1);
});
test('23:59 Berlin start day is shared by accounts even when clock crosses midnight', async () => {
  const { db, a, b, input, snap } = await setup(); await addEntry(b, input);
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-22T21:59:00Z'));
  const real = values.collectionValueSync; vi.spyOn(values, 'collectionValueSync').mockImplementation((...args) => { const result = real(...args); vi.setSystemTime(new Date('2026-10-22T22:01:00Z')); return result; });
  await snap('2026-10-22T21:59:00Z');
  expect(db.select().from(collectionSnapshot).all().map(s => [s.userId, s.day])).toEqual([[a.userId, '2026-10-22'], [b.userId, '2026-10-22']]);
});
test('DST calendar day remains stable; 400-day limit and invalid dates rejected', async () => {
  const { db, a, snap } = await setup();
  await snap('2026-10-25T00:30:00Z'); await snap('2026-10-25T01:30:00Z');
  expect(db.select().from(collectionSnapshot).all()).toHaveLength(1); expect(db.select().from(collectionSnapshot).get()?.day).toBe('2026-10-25');
  await expect(snapshotSeries(a, { from: '2026-02-30', to: '2026-03-02' })).rejects.toMatchObject({ body: { code: 'INVALID_DATE' } });
  await expect(snapshotSeries(a, { from: '2025-01-01', to: '2026-10-22' })).rejects.toMatchObject({ body: { code: 'INVALID_DATE' } });
  expect(await snapshotSeries(a, { from: '2025-09-18', to: '2026-10-22' })).toHaveLength(400);
});
test('a recorded day without any valued piece gaps only value line', async () => {
  const { db, a, input, entry, snap, series } = await setup(); await deleteEntry(a, entry.id); await addEntry(a, { ...input, variant: 'plain', purchaseMinor: 0 });
  db.delete(pricePoint).run(); await snap('2026-10-22T20:53Z'); expect((await series())[0]).toMatchObject({ valueMinor: null, costMinor: 0, piecesWithoutValue: 1 });
});

test('a disabled source clears aggregate priceDay even when another group retains market value', async () => {
  const { db, a, snap, series } = await setup(); await snap('2026-10-22T20:53Z');
  db.insert(collectionSnapshot).values({ userId: a.userId, day: '2026-10-22', gameId: 'demo-game', kind: 'sealed', purchaseFallbackMinor: 0, costMinor: 100, pieces: 1, piecesWithoutValue: 0,
    sources: { 'demo-source': { market_minor: 900, pieces: 1, purchase_minor: 100, pieces_without_purchase: 0 } }, priceDay: '2026-10-21', recordedAt: '2026-10-22T20:53Z', origin: 'job', timezone: 'Europe/Berlin', hint: [] }).run();
  await setSourceEnabled(a, 'cardmarket', false);
  expect((await series())[0]).toMatchObject({ valueMinor: 1300, market: { 'demo-source': { minor: 900, pieces: 1 } }, purchaseFallbackMinor: 400, priceDay: null });
  expect((await snapshotSeries(a, { from: '2026-10-22', to: '2026-10-22', kind: 'sealed' }))[0].priceDay).toBe('2026-10-21');
});

// Nachbesserung PR #37: Der Stand unterscheidet „Einstand unbekannt“ von „geschenkt“ (0 €); alte Stände ohne Angabe gelten
// bei 0 als unbekannt, nie als 0 €.
test('cost pieces tell unknown cost from gifts; old days without the count are unknown at 0', async () => {
  const { db, a, input, entry, snap, series } = await setup(); await deleteEntry(a, entry.id);
  await addEntry(a, { ...input, quantity: 2 }); await snap('2026-10-22T20:53Z');
  expect(db.select().from(collectionSnapshot).get()).toMatchObject({ costMinor: 0, costPieces: 0 });
  expect((await series())[0]).toMatchObject({ costMinor: 0, costKnown: false });
  await addEntry(a, { ...input, quantity: 1, purchaseMinor: 0 }); await snap('2026-10-23T20:53Z');
  expect((await series())[1]).toMatchObject({ costMinor: 0, costKnown: true });
  db.update(collectionSnapshot).set({ costPieces: null }).run();
  expect((await series()).map(p => p.costKnown)).toEqual([false, false, false]);
  db.update(collectionSnapshot).set({ costMinor: 500 }).run();
  expect((await series()).map(p => p.costKnown)).toEqual([true, true, false]);
});

// #94: Ein Fehler bei einem Konto hält die übrigen nicht auf; gezählt wird er ohne Konto-ID.
test('a failing account is counted and skipped; the other accounts get their day', async () => {
  const { a, b, input, snap, db } = await setup(); await addEntry(b, { ...input, quantity: 5, purchaseMinor: 300 });
  const real = instanceSnapshot.snapshotValues;
  vi.spyOn(instanceSnapshot, 'snapshotValues').mockImplementation((tx, userId, opts) => { if (userId === a.userId) throw new Error(`kaputt ${userId}`); return real(tx, userId, opts); });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const accounts = instanceSnapshot.snapshotAccounts(db).length;
  const result = await snap('2026-10-22T20:53Z');
  expect(result).toEqual({ day: '2026-10-22', recorded: accounts - 1, restored: 0, failed: 1 });
  // Ohne Konto-ID und ohne Fehlertext (der hier die ID trägt): nur die Art des Fehlers.
  expect(vi.mocked(console.warn).mock.calls).toEqual([['Packbinder: Tagesstand eines Kontos fehlgeschlagen (Error)']]);
  expect(db.select().from(collectionSnapshot).all().map(r => r.userId)).toEqual([b.userId]);
});
test('cancellation still ends the run', async () => {
  const { db } = await setup(); const controller = new AbortController(); controller.abort();
  await expect(snapshotAll(new Date('2026-10-22T20:53Z'), { db, timezone: 'Europe/Berlin', signal: controller.signal })).rejects.toThrow();
});
