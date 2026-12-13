import { eq } from 'drizzle-orm';
import { expect, test } from 'vitest';
import { collectionDb } from '../../../../tests/helpers/collection';
import { expectIsolation } from '../../../../tests/helpers/isolation';
import { useCleanup, useTmpDir } from '../../../../tests/helpers/tmp';
import { collectionEntry, collectionFolder, accountRate, ownProduct } from '../../db/schema/collection';
import { runInTransaction } from '../../db/tx';
import { insertOwnProduct } from './products';
import * as store from './store';
const tmp = useTmpDir(); const cleanup = useCleanup();
test('all store functions respect the caller and foreign row IDs', async () => {
  const { db, a, b, input } = await collectionDb(tmp(), cleanup);
  await expectIsolation({ users: [a, b],
    seed: async ctx => {
      const f = store.insertFolder(ctx, ctx.userId); const e = store.insertEntry(ctx, { ...input, folderId: f.id, quantity: 3 });
      const box = store.insertEntry(ctx, { itemId: 'sealed-item', quantity: 1, language: 'en', condition: 'sealed', status: 'opened', statusAt: '2026-10-01' });
      const child = store.insertEntry(ctx, { ...input, openedFromEntryId: box.id });
      // Eigenes Produkt je Konto, damit `privateProduct` eine fremde Produkt-ID bekommt (Codeprüfung 02.11.2026).
      const own = insertOwnProduct(ctx, { gameId: 'demo-game', kind: 'sealed', name: `Synthetic ${ctx.userId}`, category: 'booster', languages: ['en'], variants: [],
        setId: null, number: null, rarity: null, editionNote: null, releaseDate: null, sourceRef: null });
      expect(store.privateProduct(ctx, own.id)?.id).toBe(own.id);
      return [e.id, f.id, box.id, child.id, own.id];
    },
    rowsOf: async id => [
      ...db.select().from(collectionEntry).where(eq(collectionEntry.userId, id)).all(),
      ...db.select().from(collectionFolder).where(eq(collectionFolder.userId, id)).all(),
      ...db.select().from(ownProduct).where(eq(ownProduct.userId, id)).all(),
      ...db.select().from(accountRate).where(eq(accountRate.userId, id)).all(),
    ],
    read: {
      activeEntries: async ctx => store.activeEntries(ctx), entry: async (ctx, id) => store.entry(ctx, id),
      folders: async ctx => store.folders(ctx), folder: async (ctx, id) => store.folder(ctx, id),
      privateProduct: async (ctx, id) => store.privateProduct(ctx, id), openingContent: async (ctx, id) => store.openingContent(ctx, id),
    },
    write: {
      insertEntry: async ctx => store.insertEntry(ctx, input), changeEntry: async (ctx, id) => store.changeEntry(ctx, id, { quantity: 2 }),
      removeEntry: async (ctx, id) => store.removeEntry(ctx, id),
      splitEntry: async (ctx, id) => store.splitEntry(ctx, id, 1, { status: 'opened' }),
      mergeEntries: async (ctx, id) => { const own = store.insertEntry(ctx, input); return store.mergeEntries(ctx, own.id, [id]); }, insertFolder: async ctx => store.insertFolder(ctx, 'own'),
      changeFolder: async (ctx, id) => store.changeFolder(ctx, id, 'own'), removeFolder: async (ctx, id) => store.removeFolder(ctx, id),
      takeRate: async ctx => runInTransaction(db, () => store.takeRate(ctx, 'entry', 600)),
      checkRate: async ctx => runInTransaction(db, () => store.checkRate(ctx, 'entry', 600)),
    },
  });
});
