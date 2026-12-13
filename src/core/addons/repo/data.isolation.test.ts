import { expect, test } from 'vitest';
import { resolve } from 'node:path';
import { expectIsolation } from '../../../../tests/helpers/isolation';
import { collectionDb } from '../../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../../tests/helpers/tmp';
import { testAddon } from '../../../../tests/fixtures/addons/test-addon';
import { initializeAddons, registerAddonForTests } from '../host';
import { addonRows, addonPricePoints } from './data';
const tmp = useTmpDir(); const cleanup = useCleanup();
test('addon rows and price points isolate two users and foreign ids', async () => {
  const { db, a, b } = await collectionDb(tmp(), cleanup);
  registerAddonForTests(testAddon, resolve('tests/fixtures/addons/test-addon/drizzle')); await initializeAddons(db);
  const rows = (ctx: typeof a) => addonRows(ctx, 'test', 'addon_test_notes', 'list');
  await expectIsolation({ users: [a, b],
    seed: async ctx => [String(addonRows(ctx, 'test', 'addon_test_notes', 'insert', undefined, { text: 'Synthetic' })[0].id)],
    rowsOf: async userId => rows({ ...a, userId }),
    read: { addonRows: async ctx => rows(ctx), addonPricePoints: async ctx => addonPricePoints(ctx) },
    write: { addonRows: async (ctx, id) => { addonRows(ctx, 'test', 'addon_test_notes', 'update', id, { text: 'bad' }); addonRows(ctx, 'test', 'addon_test_notes', 'delete', id); } },
  });
  expect(rows(a)).toHaveLength(1); expect(rows(b)).toHaveLength(1);
});
