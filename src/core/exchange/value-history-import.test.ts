import { eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { collectionDb } from '../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { collectionSnapshot } from '../db/schema/pricing';
import { snapshotSeries } from '../pricing/snapshot';
import { monthReview } from '../pricing/review';
import { chartPoints } from '@/app/_lib/collection-view';
import { exportCollection } from './export';
import { restoreCollection } from './restore';
import { importValueHistory, parseValueHistoryFile, splitCost, VALUE_HISTORY_FORMAT, ValueHistoryFileError } from './value-history-import';

// Wertverlauf einmalig übernehmen (Spec Karten §3, K8): erfundene Tage und Beträge, kein Bezug zu einer Quelle.
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.restoreAllMocks());
const now = new Date('2026-11-05T12:00:00Z');
type Day = { day: string; cards?: { valueMinor: number; pieces: number }; sealed?: { valueMinor: number; pieces: number }; costMinor?: number | null };
const file = (days: Day[], over: Record<string, unknown> = {}) => parseValueHistoryFile({ format: VALUE_HISTORY_FORMAT, version: 1, gameId: 'demo-game', currency: 'EUR',
  days: days.map(d => ({ cards: { valueMinor: 0, pieces: 0 }, sealed: { valueMinor: 0, pieces: 0 }, costMinor: null, ...d })), ...over });
const rows = (db: Awaited<ReturnType<typeof collectionDb>>['db'], userId: string) => db.select().from(collectionSnapshot).where(eq(collectionSnapshot.userId, userId)).orderBy(collectionSnapshot.day, collectionSnapshot.kind).all();

test('the cost goes by value share, the remainder to cards; by pieces when the value is 0, else to cards', () => {
  expect(splitCost(1000, { valueMinor: 300, pieces: 1 }, { valueMinor: 700, pieces: 1 })).toEqual({ card: 300, sealed: 700 });
  expect(splitCost(1001, { valueMinor: 1, pieces: 1 }, { valueMinor: 2, pieces: 1 })).toEqual({ card: 334, sealed: 667 });
  expect(splitCost(900, { valueMinor: 0, pieces: 1 }, { valueMinor: 0, pieces: 2 })).toEqual({ card: 300, sealed: 600 });
  expect(splitCost(900, { valueMinor: 0, pieces: 0 }, { valueMinor: 0, pieces: 0 })).toEqual({ card: 900, sealed: 0 });
  for (const [cost, c, s] of [[7, 1, 2], [1, 3, 3], [12345, 0, 9]] as const) {
    const split = splitCost(cost, { valueMinor: c, pieces: 1 }, { valueMinor: s, pieces: 1 }); expect(split.card + split.sealed).toBe(cost);
  }
});

test('days before the first own day are written with the reserved source; graph and month show the stored value', async () => {
  const { db, a, b } = await collectionDb(tmp(), cleanup);
  // Erster eigener Stand am 03.03.; ein Tag danach wird übersprungen und gezählt.
  db.insert(collectionSnapshot).values({ userId: a.userId, day: '2026-03-03', gameId: 'demo-game', kind: 'card', purchaseFallbackMinor: 500, costMinor: 500, pieces: 1, piecesWithoutValue: 0, costPieces: 1,
    sources: {}, priceDay: null, recordedAt: 'now', origin: 'job', timezone: 'Europe/Berlin', hint: [] }).run();
  const input = file([
    { day: '2026-03-01', cards: { valueMinor: 3000, pieces: 10 }, sealed: { valueMinor: 7000, pieces: 2 }, costMinor: 5001 },
    { day: '2026-03-02', cards: { valueMinor: 0, pieces: 0 }, sealed: { valueMinor: 4000, pieces: 1 }, costMinor: 0 },
    { day: '2026-03-03', cards: { valueMinor: 9, pieces: 1 } },
    { day: '2026-03-04', cards: { valueMinor: 9, pieces: 1 } },
    { day: '2026-02-28' },
  ]);
  const result = await importValueHistory(a, input, { now });
  expect(result).toEqual({ status: 'imported', counts: { days: 5, new: 2, rows: 3, existing: 1, later: 1, empty: 1 } });
  expect(rows(db, a.userId).map(r => [r.day, r.kind, r.costMinor, r.costPieces, r.pieces, r.piecesWithoutValue, r.origin, r.sources])).toEqual([
    ['2026-03-01', 'card', 1501, 10, 10, 0, 'restored', { imported: { market_minor: 3000, pieces: 10, purchase_minor: 1501, pieces_without_purchase: 0 } }],
    ['2026-03-01', 'sealed', 3500, 2, 2, 0, 'restored', { imported: { market_minor: 7000, pieces: 2, purchase_minor: 3500, pieces_without_purchase: 0 } }],
    ['2026-03-02', 'sealed', 0, 1, 1, 0, 'restored', { imported: { market_minor: 4000, pieces: 1, purchase_minor: 0, pieces_without_purchase: 0 } }],
    ['2026-03-03', 'card', 500, 1, 1, 0, 'job', {}],
  ]);
  expect(rows(db, b.userId)).toEqual([]);
  const series = await snapshotSeries(a, { from: '2026-03-01', to: '2026-03-03' });
  // Gespeicherter Wert statt Kaufpreis-Ersatz; Einstand exakt, auch bekannter Einstand 0.
  expect(series.map(d => [d.day, d.valueMinor, d.costMinor, d.costKnown, d.imported])).toEqual([['2026-03-01', 10000, 5001, true, true], ['2026-03-02', 4000, 0, true, true], ['2026-03-03', 500, 500, true, false]]);
  expect(chartPoints(series).map(p => [p.day, p.valueMinor, p.marketMinor, p.fallbackMinor, p.costMinor])).toEqual([['2026-03-01', 10000, 10000, null, 5001], ['2026-03-02', 4000, 4000, null, 0], ['2026-03-03', 500, null, 500, 500]]);
  const review = await monthReview(a, '2026-03', { today: '2026-11-05' });
  expect(review.byCurrency[0]).toMatchObject({ currency: 'EUR', valueMinor: Math.round((10000 + 4000 + 500) / 3), days: 3, fallbackOnly: false });
  expect(review.importedUntil).toBe('2026-03-02');
  // Zweiter Lauf: nichts Neues.
  expect((await importValueHistory(a, input, { now })).counts).toMatchObject({ new: 0, existing: 3, later: 1 });
});

test('without an own day every day is written; a known cost needs pieces, an unknown one stays unknown', async () => {
  const { db, a } = await collectionDb(tmp(), cleanup);
  await importValueHistory(a, file([{ day: '2026-02-23', cards: { valueMinor: 100, pieces: 2 } }]), { now });
  expect(rows(db, a.userId)).toMatchObject([{ day: '2026-02-23', kind: 'card', costMinor: 0, costPieces: null, sources: { imported: { pieces_without_purchase: 2 } } }]);
  expect((await snapshotSeries(a, { from: '2026-02-23', to: '2026-02-23' }))[0]).toMatchObject({ valueMinor: 100, costKnown: false });
});

test('dry run changes nothing; an invalid line aborts without a change and names line and field only', async () => {
  const { db, a } = await collectionDb(tmp(), cleanup);
  expect(await importValueHistory(a, file([{ day: '2026-03-01', cards: { valueMinor: 1, pieces: 1 } }]), { now, dryRun: true })).toMatchObject({ status: 'dry-run', counts: { new: 1 } });
  expect(rows(db, a.userId)).toEqual([]);
  const bad = (days: unknown[], over: Record<string, unknown> = {}) => { try { parseValueHistoryFile({ format: VALUE_HISTORY_FORMAT, version: 1, gameId: 'demo-game', currency: 'EUR', days, ...over }); return null; } catch (error) { return error instanceof ValueHistoryFileError ? [error.code, error.line, error.field] : error; } };
  const day = { day: '2026-03-01', cards: { valueMinor: 1, pieces: 1 }, sealed: { valueMinor: 0, pieces: 0 }, costMinor: null };
  expect(bad([day, { ...day, cards: { valueMinor: -1, pieces: 1 } }])).toEqual(['INVALID_FILE', 2, 'cards']);
  expect(bad([day, { ...day, day: '2026-02-30' }])).toEqual(['INVALID_FILE', 2, 'day']);
  expect(bad([day, day])).toEqual(['DUPLICATE_DAY', 2, 'day']);
  // Ein Wert ohne Stück würde als „kein Wert“ erscheinen: ungültig.
  expect(bad([{ ...day, cards: { valueMinor: 5, pieces: 0 } }])).toEqual(['INVALID_FILE', 1, 'cards']);
  expect(bad([day], { currency: 'USD' })).toEqual(['INVALID_FILE', null, 'currency']);
  expect(bad([{ ...day, extra: 1 }])).toEqual(['INVALID_FILE', 1, 'extra']);
  // Gegen die Instanz: Tag in der Zukunft, unbekanntes oder ausgeschaltetes Spiel; nichts wird geschrieben.
  await expect(importValueHistory(a, file([day, { ...day, day: '2026-12-01' }]), { now })).rejects.toMatchObject({ code: 'INVALID_DATE', line: 2, field: 'day' });
  await expect(importValueHistory(a, file([day], { gameId: 'unknown-game' }), { now })).rejects.toMatchObject({ code: 'UNKNOWN_GAME', line: null, field: 'gameId' });
  expect(rows(db, a.userId)).toEqual([]);
});

test('another unknown source still falls back to the purchase replacement; the reserved one never does', async () => {
  const { db, a } = await collectionDb(tmp(), cleanup);
  const row = (day: string, source: string) => ({ userId: a.userId, day, gameId: 'demo-game', kind: 'card' as const, purchaseFallbackMinor: 0, costMinor: 50, pieces: 1, piecesWithoutValue: 0, costPieces: 1,
    sources: { [source]: { market_minor: 900, pieces: 1, purchase_minor: 50, pieces_without_purchase: 0 } }, priceDay: null, recordedAt: 'now', origin: 'restored' as const, timezone: 'Europe/Berlin', hint: [] });
  db.insert(collectionSnapshot).values([row('2026-03-01', 'imported'), row('2026-03-02', 'gone-source')]).run();
  expect((await snapshotSeries(a, { from: '2026-03-01', to: '2026-03-02' })).map(d => [d.valueMinor, d.hints, d.imported])).toEqual([[900, [], true], [50, ['source-off'], false]]);
});

test('export → restore keeps the imported days with their value', async () => {
  const source = await collectionDb(tmp(), cleanup);
  await importValueHistory(source.a, file([{ day: '2026-03-01', cards: { valueMinor: 1234, pieces: 3 }, costMinor: 1000 }]), { now });
  const doc = await exportCollection(source.a);
  const target = await collectionDb(tmp(), cleanup);
  await restoreCollection(target.b, JSON.stringify(doc));
  expect((await snapshotSeries(target.b, { from: '2026-03-01', to: '2026-03-01' })).map(d => [d.valueMinor, d.costMinor, d.imported])).toEqual([[1234, 1000, true]]);
});
