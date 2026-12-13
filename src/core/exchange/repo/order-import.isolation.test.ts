import { eq } from 'drizzle-orm';
import { afterEach, test, vi } from 'vitest';
import { collectionDb } from '../../../../tests/helpers/collection';
import { expectIsolation } from '../../../../tests/helpers/isolation';
import { useCleanup, useTmpDir } from '../../../../tests/helpers/tmp';
import { collectionEntry, importPending, orderImportKey } from '../../db/schema/collection';
import * as repo from './order-import';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());

// Spec Bestellungen §4: Kennungen, Zeilen und Dublettenprüfung des Bestell-Imports bleiben im Konto (fremde IDs und Kennungen).
test('order import queries respect account scope', async () => {
  const { db, a, b, item } = await collectionDb(tmp(), cleanup);
  await expectIsolation({ users: [a, b],
    seed: async ctx => {
      const key = `order-key-${ctx.userId}`; const entry = `entry-${ctx.userId}`;
      db.insert(orderImportKey).values({ userId: ctx.userId, key, createdAt: 'now' }).run();
      db.insert(collectionEntry).values({ id: entry, userId: ctx.userId, itemId: item.id, quantity: 1, language: 'en', variant: 'plain', condition: 'NM', purchaseDate: '2026-03-01',
        createdAt: 'now', updatedAt: 'now' }).run();
      return [key, entry];
    },
    rowsOf: async userId => [db.select().from(orderImportKey).where(eq(orderImportKey.userId, userId)).all(), db.select().from(importPending).where(eq(importPending.userId, userId)).all()],
    read: { knownOrderKeys: async (ctx, id) => repo.knownOrderKeys(ctx, [id]), orderDuplicateEntries: async ctx => repo.orderDuplicateEntries(ctx) },
    write: { addOrderImportKey: async (ctx, id) => repo.addOrderImportKey(ctx, id, 'now'),
      insertOrderPending: async (ctx, id) => repo.insertOrderPending(ctx, { id: `pending-${id}`, userId: 'b', reason: 'order', kind: 'card', gameId: 'demo-game', name: 'Synthetic', quantity: 1, createdAt: 'now' }) },
  });
});
