import { test } from 'vitest';
import { eq } from 'drizzle-orm';
import { expectIsolation } from '../../../../tests/helpers/isolation';
import { collectionDb } from '../../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../../tests/helpers/tmp';
import { userPreference, userTheme } from '../../db/schema/themes';
import { countOwnThemes, customThemeRow, deleteOwnTheme, insertOwnTheme, listOwnThemes, ownTheme, preference, replaceOwnTheme, setPreferenceRow, upsertCustomTheme } from './themes';
const tmp = useTmpDir(); const cleanup = useCleanup();
test('theme repositories never read or modify another account', async () => {
  const d = await collectionDb(tmp(), cleanup);
  await expectIsolation({ users: [d.a, d.b],
    seed: async ctx => {
      const row = insertOwnTheme(ctx, { kind: 'file', data: '{"synthetic":true}' });
      setPreferenceRow(ctx, { themeId: row.id, mode: 'dark' });
      return [row.id];
    },
    rowsOf: async userId => [...d.db.select().from(userTheme).where(eq(userTheme.userId, userId)).all(), ...d.db.select().from(userPreference).where(eq(userPreference.userId, userId)).all()],
    read: { listOwnThemes: async ctx => listOwnThemes(ctx), ownTheme: async (ctx, id) => ownTheme(ctx, id) ?? null,
      countOwnThemes: async ctx => countOwnThemes(ctx), customThemeRow: async ctx => customThemeRow(ctx) ?? null, preference: async ctx => preference(ctx) },
    write: { deleteOwnTheme: async (ctx, id) => deleteOwnTheme(ctx, id), replaceOwnTheme: async (ctx, id) => replaceOwnTheme(ctx, id, '{"changed":true}'),
      upsertCustomTheme: async ctx => upsertCustomTheme(ctx, '{"custom":true}'), insertOwnTheme: async ctx => insertOwnTheme(ctx, { kind: 'file', data: '{}' }),
      setPreferenceRow: async (ctx, id) => setPreferenceRow(ctx, { themeId: id, mode: 'light' }) },
  });
});
