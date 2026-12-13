import { test } from 'vitest';
import { eq } from 'drizzle-orm';
import { expectIsolation } from '../../../../tests/helpers/isolation';
import { collectionDb } from '../../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../../tests/helpers/tmp';
import { collectionEntry } from '../../db/schema/collection';
import { addEntry, collectionTransaction } from '../../collection/commands';
import { exportCollection } from '../export';
import { restoreData } from './restore';
const tmp = useTmpDir(); const cleanup = useCleanup();
test('restore rejects foreign local references and cannot change another account', async () => {
  const d = await collectionDb(tmp(), cleanup); const empty = await exportCollection(d.c);
  await expectIsolation({ users: [d.a, d.b],
    seed: async ctx => { const result = await addEntry(ctx, d.input); return 'entry' in result ? [result.entry.id] : []; },
    rowsOf: async userId => d.db.select().from(collectionEntry).where(eq(collectionEntry.userId, userId)).all(),
    write: { restoreData: async ctx => collectionTransaction(ctx, tx => restoreData(tx, empty)) },
  });
});
