import { test } from 'vitest';
import { expectIsolation } from '../../../../../../../helpers/isolation';
import { rowsOf } from '../store';
import { addItem, listItems } from './items';

// Fehler mit Absicht: deleteItem wird nicht geprüft.
test('items are isolated', async () => {
  await expectIsolation({
    users: [{ userId: 'a', role: 'user' }, { userId: 'b', role: 'user' }],
    seed: async ctx => [(await addItem(ctx, 'x')).id],
    rowsOf: async userId => rowsOf(userId),
    read: { listItems: ctx => listItems(ctx) },
  });
});
