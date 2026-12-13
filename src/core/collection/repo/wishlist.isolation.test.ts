import { eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { collectionDb } from '../../../../tests/helpers/collection';
import { expectIsolation } from '../../../../tests/helpers/isolation';
import { useCleanup, useTmpDir } from '../../../../tests/helpers/tmp';
import { collectionEntry, wishlistItem } from '../../db/schema/collection';
import * as repo from './wishlist';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());

// Spec Wunschliste §5: zweites Konto sieht und ändert nichts. Wird ohne Kontofilter rot.
test('wishlist queries respect account scope', async () => {
  const { db, a, b, item } = await collectionDb(tmp(), cleanup);
  await expectIsolation({ users: [a, b],
    seed: async ctx => { const id = `wish-${ctx.userId}`; repo.insertWish(ctx, { id, itemId: item.id, variant: 'plain', language: null, note: 'Synthetic', createdAt: '2026-11-01T00:00:00.000Z' }); repo.updateWishRow(ctx, id, { variant: 'plain', language: null, note: 'Synthetic', targetMinor: 100, targetCurrency: 'EUR' }); return [id]; },
    rowsOf: async userId => db.select().from(wishlistItem).where(eq(wishlistItem.userId, userId)).all(),
    read: { wishRow: async (ctx, id) => repo.wishRow(ctx, id) ?? null, wishlistCount: async ctx => repo.wishlistCount(ctx), wishlistRows: async ctx => repo.wishlistRows(ctx, {}), wishlistRowsWithTarget: async ctx => repo.wishlistRows(ctx, { withTarget: true }),
      wishRowsOfItems: async ctx => repo.wishRowsOfItems(ctx, [item.id]), findWish: async ctx => repo.findWish(ctx, { itemId: item.id, variant: 'plain', language: null }) ?? null,
      exchangeRows: async ctx => repo.exchangeWishes(ctx), wishlistGames: async ctx => repo.wishlistGames(ctx), wishLinkDetails: async (ctx, id) => repo.wishLinkDetails(ctx, id) ?? null },
    write: { updateWishRow: async (ctx, id) => repo.updateWishRow(ctx, id, { variant: null, language: null, note: 'changed', targetMinor: 1, targetCurrency: 'EUR' }), deleteWishRow: async (ctx, id) => repo.deleteWishRow(ctx, id),
      deleteWishesOfItem: async ctx => repo.deleteWishesOfItem(ctx, item.id), insertMany: async ctx => repo.insertWishes(ctx, [{ id: `other-${ctx.userId}`, itemId: item.id, variant: 'reverse', language: null, note: null, createdAt: 'later' }]) },
  });
  expect(db.select().from(wishlistItem).where(eq(wishlistItem.userId, b.userId)).all().length).toBeGreaterThan(0);
});

// Gegenlesen #80: Ein Wahrheitswert ist keine fremde ID, `expectIsolation` sähe ihn nicht. Der fremde Posten liegt deshalb nur bei B.
test('„already in the collection“ never reads the entries of another account', async () => {
  const { db, a, b, item } = await collectionDb(tmp(), cleanup);
  repo.insertWish(a, { id: 'wish-a', itemId: item.id, variant: null, language: null, note: null, createdAt: '2026-11-01T00:00:00.000Z' });
  db.insert(collectionEntry).values({ id: 'entry-b', userId: b.userId, itemId: item.id, quantity: 1, language: 'en', variant: 'plain', condition: 'NM', status: 'active', createdAt: 'now', updatedAt: 'now' }).run();
  expect(repo.wishlistRows(a, {}).map(r => !!r.owned)).toEqual([false]);
  db.insert(collectionEntry).values({ id: 'entry-a', userId: a.userId, itemId: item.id, quantity: 1, language: 'en', variant: 'plain', condition: 'NM', status: 'active', createdAt: 'now', updatedAt: 'now' }).run();
  expect(repo.wishlistRows(a, {}).map(r => !!r.owned)).toEqual([true]);
});
