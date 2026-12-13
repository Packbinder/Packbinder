import { eq } from 'drizzle-orm';
import { afterEach, test, vi } from 'vitest';
import { collectionDb } from '../../../../tests/helpers/collection';
import { expectIsolation } from '../../../../tests/helpers/isolation';
import { useCleanup, useTmpDir } from '../../../../tests/helpers/tmp';
import { importPending } from '../../db/schema/collection';
import * as repo from './pending';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());

// Nachtrag Abgleich §4: Isolation der Liste „Zu klären“ (fremde IDs).
test('pending list queries respect account scope', async () => {
  const { db, a, b } = await collectionDb(tmp(), cleanup);
  await expectIsolation({ users: [a, b],
    seed: async ctx => {
      const id = `pending-${ctx.userId}`;
      db.insert(importPending).values({ id, userId: ctx.userId, reason: 'unmatched-no-id', kind: 'card', gameId: 'demo-game', name: 'Synthetic', quantity: 1, createdAt: 'now' }).run();
      return [id];
    },
    rowsOf: async userId => db.select().from(importPending).where(eq(importPending.userId, userId)).all(),
    read: { pendingRows: async ctx => repo.pendingRows(ctx, 0, 50), pendingRow: async (ctx, id) => repo.pendingRow(ctx, id) ?? null, pendingCount: async ctx => repo.pendingCount(ctx) },
    write: { removePending: async (ctx, id) => repo.removePending(ctx, id) },
  });
});
