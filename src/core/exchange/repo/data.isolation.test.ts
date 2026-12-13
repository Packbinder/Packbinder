import { expect, test } from 'vitest';
import { eq } from 'drizzle-orm';
import { expectIsolation } from '../../../../tests/helpers/isolation';
import { collectionDb } from '../../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../../tests/helpers/tmp';
import { collectionEntry, collectionFolder } from '../../db/schema/collection';
import { addEntry } from '../../collection/commands';
import { exchangeData, accountRestoreState, accountContents, unexportedContents, setDescriptor, itemDescriptor, packageVersions, writeRestored, saveImportManifest, removeImportedContent } from './data';
const tmp = useTmpDir(); const cleanup = useCleanup();
test('exchange repositories never read or modify another user', async () => {
  const d = await collectionDb(tmp(), cleanup);
  await expectIsolation({ users: [d.a, d.b],
    seed: async ctx => { const result = await addEntry(ctx, d.input); return 'entry' in result ? [result.entry.id] : []; },
    rowsOf: async userId => d.db.select().from(collectionEntry).where(eq(collectionEntry.userId, userId)).all(),
    read: { exchangeData: async ctx => exchangeData(ctx), accountRestoreState: async ctx => accountRestoreState(ctx), accountContents: async ctx => accountContents(ctx), unexportedContents: async ctx => unexportedContents(ctx),
      setDescriptor: async ctx => setDescriptor(ctx, d.set.id), itemDescriptor: async ctx => itemDescriptor(ctx, d.item.id), packageVersions: async ctx => packageVersions(ctx) },
    write: { writeRestored: async (ctx, foreignId) => writeRestored(ctx, { folders: [{ id: `folder-${foreignId}`, userId: d.b.userId, name: 'Synthetic', nameKey: 'synthetic', createdAt: 'now' }], entries: [], ownProducts: [], snapshots: [], account: { name: 'Synthetic changed', country: 'DE', locale: 'de' }, exportId: 'Synthetic' }),
      saveImportManifest: async ctx => saveImportManifest(ctx, { version: 1, rows: { collection_entry: {}, collection_folder: {}, own_product: {} } }),
      removeImportedContent: async ctx => removeImportedContent(ctx) },
  });
  expect(d.db.select().from(collectionFolder).where(eq(collectionFolder.userId, d.b.userId)).all()).toEqual([]);
});
