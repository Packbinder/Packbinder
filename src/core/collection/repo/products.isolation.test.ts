import { and, eq } from 'drizzle-orm';
import { afterEach, test, vi } from 'vitest';
import { collectionDb } from '../../../../tests/helpers/collection';
import { expectIsolation } from '../../../../tests/helpers/isolation';
import { useCleanup, useTmpDir } from '../../../../tests/helpers/tmp';
import { ownProduct, catalogConfirmation, collectionEntry } from '../../db/schema/collection';
import * as store from './products';
import { insertEntry } from './store';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());
const input = { gameId: 'demo-game', kind: 'sealed' as const, name: 'Synthetic', category: 'booster', languages: ['en'], variants: [],
  setId: null, number: null, rarity: null, editionNote: null, releaseDate: null, sourceRef: null };
test('product, eligibility and confirmation queries respect account scope', async () => {
  const { db, a, b } = await collectionDb(tmp(), cleanup);
  await expectIsolation({ users: [a, b],
    seed: async ctx => {
      const own = store.insertOwnProduct(ctx, input);
      // Zurückgehalten, damit releaseHeldOwnProduct mit einer fremden ID etwas ändern könnte.
      db.update(ownProduct).set({ reviewHeldAt: 'synthetic' }).where(eq(ownProduct.id, own.id)).run();
      const row = insertEntry(ctx, { ownProductId: own.id, quantity: 1, language: 'en', condition: 'sealed' });
      store.recordConfirmation(ctx, { kind: 'candidate', id: `subject-${ctx.userId}` });
      return [own.id, row.id, `subject-${ctx.userId}`];
    },
    rowsOf: async userId => [
      ...db.select().from(ownProduct).where(eq(ownProduct.userId, userId)).all(),
      ...db.select().from(collectionEntry).where(eq(collectionEntry.userId, userId)).all(),
      ...db.select().from(catalogConfirmation).where(and(eq(catalogConfirmation.userId, userId))).all(),
    ],
    read: { ownProducts: async ctx => store.ownProducts(ctx), confirmationAccount: async ctx => store.confirmationAccount(ctx), reviewGameIds: async ctx => store.reviewGameIds(ctx),
      activeConfirmation: async (ctx, id) => store.activeConfirmation(ctx, { kind: 'candidate', id }),
      similarCatalogItems: async ctx => store.similarCatalogItems(ctx, 'demo-game', 'Synthetic') },
    write: { insertOwnProduct: async ctx => store.insertOwnProduct(ctx, input),
      recordConfirmation: async (ctx, id) => store.recordConfirmation(ctx, { kind: 'candidate', id }),
      releaseHeldOwnProduct: async (ctx, id) => store.releaseHeldOwnProduct(ctx, id) },
  });
});
