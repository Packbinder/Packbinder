import { test } from 'vitest';
import { expectIsolation } from '../../../../../../../helpers/isolation';
import { listItems } from './items';

test('items are isolated', async () => {
  await expectIsolation({
    users: [{ userId: 'a', role: 'user' }, { userId: 'b', role: 'user' }],
    seed: async ctx => [ctx.userId],
    rowsOf: async userId => listItems(userId),
    read: { listItems: ctx => listItems(ctx.userId) },
  });
});
