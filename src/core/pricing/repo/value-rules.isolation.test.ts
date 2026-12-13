import { afterEach, test, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { collectionDb } from '../../../../tests/helpers/collection';
import { expectIsolation } from '../../../../tests/helpers/isolation';
import { useCleanup, useTmpDir } from '../../../../tests/helpers/tmp';
import { insertEntry } from '../../collection/repo/store';
import { accountValueRule } from '../../db/schema/pricing';
import * as repo from './value-rules';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());

// Spec Abschlag §3 „Rechte“: nur eigene Regeln, andere Konten sehen nichts davon.
test('value rules respect account scope', async () => {
  const { db, a, b, input } = await collectionDb(tmp(), cleanup);
  await expectIsolation({ users: [a, b],
    seed: async ctx => {
      insertEntry(ctx, { ...input, language: ctx.userId === 'a' ? 'en' : 'de' });
      repo.writeValueRules(ctx, true, [{ kind: 'condition', key: 'EX', percent: ctx.userId === 'a' ? 85 : 70 }]);
      return [`EX-${ctx.userId}`];
    },
    rowsOf: async userId => db.select().from(accountValueRule).where(eq(accountValueRule.userId, userId)).all(),
    read: { valueRuleState: async ctx => repo.valueRuleState(ctx), activeCardLanguages: async ctx => repo.activeCardLanguages(ctx) },
    write: { writeValueRules: async ctx => repo.writeValueRules(ctx, true, [{ kind: 'condition', key: 'NM', percent: 90 }]), replaceValueRules: async ctx => repo.replaceValueRules(ctx, false, []) },
  });
});
