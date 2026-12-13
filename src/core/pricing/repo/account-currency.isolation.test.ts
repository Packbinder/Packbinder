import { eq } from 'drizzle-orm';
import { test } from 'vitest';
import { useCleanup, useTmpDir } from '../../../../tests/helpers/tmp';
import { collectionDb } from '../../../../tests/helpers/collection';
import { expectIsolation } from '../../../../tests/helpers/isolation';
import { accountCurrency } from '../../db/schema/pricing';
import { accountCurrencyRow, storeAccountCurrency } from './account-currency';
const tmp = useTmpDir(); const cleanup = useCleanup();
test('account currency is read and written only for the ctx account', async () => {
  const { db, a, b } = await collectionDb(tmp(), cleanup);
  await expectIsolation({ users: [a, b],
    seed: async ctx => { storeAccountCurrency(ctx, ctx.userId === a.userId ? ['EUR'] : ['USD', 'EUR']); return [ctx.userId]; },
    rowsOf: async id => db.select().from(accountCurrency).where(eq(accountCurrency.userId, id)).all(),
    read: { accountCurrencyRow: async ctx => accountCurrencyRow(ctx) },
    write: { storeAccountCurrency: async ctx => storeAccountCurrency(ctx, ['EUR']) },
  });
});
