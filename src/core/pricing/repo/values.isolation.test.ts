import { eq } from 'drizzle-orm';
import { test } from 'vitest';
import { useCleanup, useTmpDir } from '../../../../tests/helpers/tmp';
import { collectionDb } from '../../../../tests/helpers/collection';
import { expectIsolation } from '../../../../tests/helpers/isolation';
import { addEntry, createFolder } from '../../collection/commands';
import { collectionEntry } from '../../db/schema/collection';
import { moverEntries, ownedVariants, ownVariantSince, ownVariantsSince, valueEntries, linkDetails } from './values';
const tmp = useTmpDir(); const cleanup = useCleanup();
test('value input rows and filters are scoped to the account on ctx.db', async () => {
  const { db, a, b, input } = await collectionDb(tmp(), cleanup);
  await expectIsolation({ users: [a, b],
    seed: async ctx => { const folder = await createFolder(ctx, 'Synthetic'); const result = await addEntry(ctx, { ...input, folderId: folder.id }); return ['entry' in result ? result.entry.id : '', folder.id]; },
    rowsOf: async id => db.select().from(collectionEntry).where(eq(collectionEntry.userId, id)).all(),
    read: { moverEntries: async ctx => moverEntries(ctx), linkDetails: async (ctx, id) => linkDetails(ctx, id), valueEntries: async ctx => valueEntries(ctx), filtered: async (ctx, id) => valueEntries(ctx, { folderId: id }),
      ownedVariants: async (ctx, id) => ownedVariants(ctx, [id, input.itemId, 'sealed-item']),
      ownVariantSince: async (ctx, id) => [ownVariantSince(ctx, id, 'plain'), ownVariantSince(ctx, input.itemId, 'plain') !== null],
      ownVariantsSince: async ctx => [...ownVariantsSince(ctx).keys()] },
  });
});
