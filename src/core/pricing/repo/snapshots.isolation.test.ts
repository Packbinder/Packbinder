import { eq } from 'drizzle-orm';
import { expect, test } from 'vitest';
import { useCleanup, useTmpDir } from '../../../../tests/helpers/tmp';
import { collectionDb } from '../../../../tests/helpers/collection';
import { expectIsolation } from '../../../../tests/helpers/isolation';
import { collectionSnapshot, type SnapshotSource } from '../../db/schema/pricing';
import { insertImportedSnapshots, snapshotDayState, snapshotMonths, snapshots } from './snapshots';
const tmp = useTmpDir(); const cleanup = useCleanup();
test('snapshot history is scoped to ctx user and connection', async () => {
  const { db, a, b } = await collectionDb(tmp(), cleanup);
  await expectIsolation({ users: [a, b], seed: async ctx => {
    db.insert(collectionSnapshot).values({ userId: ctx.userId, day: '2026-10-22', gameId: 'demo-game', kind: 'card', pieces: 1, piecesWithoutValue: 0, costMinor: 100, purchaseFallbackMinor: 100, sources: {}, priceDay: null, recordedAt: ctx.userId, origin: 'job', timezone: 'UTC', hint: [] }).run(); return [ctx.userId];
  }, rowsOf: async id => db.select().from(collectionSnapshot).where(eq(collectionSnapshot.userId, id)).all(),
    read: { snapshotMonths: async ctx => snapshotMonths(ctx), snapshots: async ctx => snapshots(ctx, { from: '2026-10-22', to: '2026-10-22' }), foreignFilter: async (ctx, id) => snapshots(ctx, { from: '2026-10-22', to: '2026-10-22', gameId: id }) },
  });
});

// Gegenlesen #80: Ein Monat ist keine fremde ID. Der fremde Stand liegt deshalb in einem anderen Monat.
test('the months of the review never name a month of another account', async () => {
  const { db, a, b } = await collectionDb(tmp(), cleanup);
  const stand = (userId: string, day: string) => db.insert(collectionSnapshot).values({ userId, day, gameId: 'demo-game', kind: 'card', pieces: 1, piecesWithoutValue: 0, costMinor: 100, purchaseFallbackMinor: 0, sources: {}, recordedAt: `${day}T22:53:00.000Z`, origin: 'job', timezone: 'UTC', hint: [] }).run();
  stand(a.userId, '2026-10-22'); stand(b.userId, '2026-09-22');
  expect(snapshotMonths(a)).toEqual(['2026-10']);
  expect(snapshotMonths(b)).toEqual(['2026-09']);
});

// Wertverlauf übernehmen (Spec Karten §3): Tage und erster eigener Tag nur des eigenen Kontos; B hat frühere und übernommene Tage.
test('the import of the value history only sees and writes the caller’s days', async () => {
  const { db, a, b } = await collectionDb(tmp(), cleanup);
  const row = (day: string, imported: boolean) => ({ day, gameId: 'demo-game', kind: 'card' as const, pieces: 1, piecesWithoutValue: 0, costMinor: 0, purchaseFallbackMinor: 0,
    sources: (imported ? { imported: { market_minor: 5, pieces: 1, purchase_minor: 0, pieces_without_purchase: 1 } } : {}) as Record<string, SnapshotSource>, priceDay: null, recordedAt: 'now', origin: 'restored' as const, timezone: 'UTC', hint: [] });
  await expectIsolation({ users: [a, b], seed: async ctx => {
    const days = ctx.userId === b.userId ? ['2026-01-01', '2026-02-01'] : ['2026-10-22'];
    days.forEach((day, n) => db.insert(collectionSnapshot).values({ ...row(day, n === 0 && ctx.userId === b.userId), userId: ctx.userId }).run());
    return days.map(day => `${ctx.userId}:${day}`);
  }, rowsOf: async id => db.select().from(collectionSnapshot).where(eq(collectionSnapshot.userId, id)).all(),
    read: { snapshotDayState: async ctx => { const state = snapshotDayState(ctx); return { days: [...state.days].sort(), firstOwn: state.firstOwn }; } },
    write: { insertImportedSnapshots: async ctx => insertImportedSnapshots(ctx, [row('2025-12-01', true)]) },
  });
  expect(snapshotDayState(a)).toEqual({ days: new Set(['2026-10-22', '2025-12-01']), firstOwn: '2026-10-22' });
  expect(() => insertImportedSnapshots(a, [{ ...row('2025-11-01', false) }])).toThrow();
  expect(() => insertImportedSnapshots(a, [{ ...row('2025-11-01', true), origin: 'job' }])).toThrow();
});
