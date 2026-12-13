import { and, eq } from 'drizzle-orm';
import { afterEach, test, vi } from 'vitest';
import { collectionDb } from '../../../../tests/helpers/collection';
import { expectIsolation } from '../../../../tests/helpers/isolation';
import { useCleanup, useTmpDir } from '../../../../tests/helpers/tmp';
import { catalogConfirmation, catalogCorrectionProposal } from '../../db/schema/collection';
import * as repo from './corrections';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());

// Spec Katalog korrigieren §3.1: eigene Vorschläge und eigene Bestätigungen nur im eigenen Konto (fremde Vorschlags-IDs).
test('correction proposal queries respect account scope', async () => {
  const { db, a, b, item } = await collectionDb(tmp(), cleanup);
  await expectIsolation({ users: [a, b],
    seed: async ctx => {
      const id = `proposal-${ctx.userId}`;
      db.insert(catalogCorrectionProposal).values({ id, userId: ctx.userId, itemId: item.id, field: 'nameEn', value: `Fix ${ctx.userId}`, createdAt: 'now' }).run();
      db.insert(catalogConfirmation).values({ id: `confirmation-${ctx.userId}`, userId: ctx.userId, subjectKind: 'correction', subjectId: id, createdAt: 'now' }).run();
      return [id];
    },
    rowsOf: async userId => [db.select().from(catalogCorrectionProposal).where(eq(catalogCorrectionProposal.userId, userId)).all(),
      db.select().from(catalogConfirmation).where(and(eq(catalogConfirmation.userId, userId), eq(catalogConfirmation.subjectKind, 'correction'))).all()],
    read: { openProposalCount: async ctx => repo.openProposalCount(ctx), ownProposalFor: async ctx => repo.ownProposalFor(ctx, item.id, 'nameEn') ?? null,
      ownProposals: async ctx => repo.ownProposals(ctx, [item.id]) },
    write: { removeProposal: async (ctx, id) => repo.removeProposal(ctx, id), revokeOwnConfirmations: async (ctx, id) => repo.revokeOwnConfirmations(ctx, [id]),
      insertProposal: async ctx => repo.insertProposal(ctx, { itemId: item.id, field: 'nameEn', value: 'Other', note: null }) },
  });
});
