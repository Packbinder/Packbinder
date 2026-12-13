import { test } from 'vitest';
import { eq } from 'drizzle-orm';
import { expectIsolation } from '../../../../tests/helpers/isolation';
import { collectionDb } from '../../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../../tests/helpers/tmp';
import { idea, ideaProposal, ideaVote } from '../../db/schema/ideas';
import { accountLocale, countOwnProposalsSince, deleteVote, insertProposal, insertVote, ownProposalRows, ownVotes } from './ideas';
const tmp = useTmpDir(); const cleanup = useCleanup();

// Je Konto eine eigene Idee, damit eine geteilte Idee nicht als fremde Zeile zählt; fremde IDs sind Idee und Vorschlag von B.
test('idea repositories never read or modify another account', async () => {
  const d = await collectionDb(tmp(), cleanup);
  await expectIsolation({ users: [d.a, d.b],
    seed: async ctx => {
      const ideaId = `idea-${ctx.userId}`;
      d.db.insert(idea).values({ id: ideaId, titleDe: 'Synthetic', createdAt: 'now', updatedAt: 'now' }).run();
      insertVote(ctx, ideaId);
      const proposal = insertProposal(ctx, { locale: 'de', title: 'Synthetic', body: '', state: 'approved', ideaId, createdAt: '2026-10-26T00:00:00.000Z', decidedAt: null });
      return [ideaId, proposal];
    },
    rowsOf: async userId => [...d.db.select().from(ideaVote).where(eq(ideaVote.userId, userId)).all(), ...d.db.select().from(ideaProposal).where(eq(ideaProposal.userId, userId)).all()],
    read: { ownVotes: async ctx => ownVotes(ctx), ownProposalRows: async ctx => ownProposalRows(ctx),
      countOwnProposalsSince: async ctx => countOwnProposalsSince(ctx, '2026-01-01T00:00:00.000Z'), accountLocale: async ctx => accountLocale(ctx) },
    write: { insertVote: async (ctx, id) => insertVote(ctx, id), deleteVote: async (ctx, id) => deleteVote(ctx, id),
      insertProposal: async (ctx, id) => insertProposal(ctx, { locale: 'en', title: 'x', body: '', state: 'approved', ideaId: id, createdAt: 'now', decidedAt: null }) },
  });
});
