import { eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { collectionDb } from '../../../../tests/helpers/collection';
import { expectIsolation } from '../../../../tests/helpers/isolation';
import { useCleanup, useTmpDir } from '../../../../tests/helpers/tmp';
import { userPreference } from '../../db/schema/themes';
import * as repo from './price-alerts';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());

// Spec Preis-Hinweise §3: nur die eigene Einstellung. Wird ohne Kontofilter rot.
test('the alert setting of one account never reaches another', async () => {
  const { db, a, b, c } = await collectionDb(tmp(), cleanup);
  await expectIsolation({ users: [a, b],
    seed: async ctx => { repo.writePriceAlertSettings(ctx, ctx.userId === a.userId ? { on: true, percent: 31, minMinor: 310 } : { on: true, percent: 42, minMinor: 420 }); return [`pref-${ctx.userId}`]; },
    rowsOf: async userId => db.select().from(userPreference).where(eq(userPreference.userId, userId)).all(),
    read: { priceAlertSettings: async ctx => repo.priceAlertSettings(ctx) },
    write: { writePriceAlertSettings: async ctx => repo.writePriceAlertSettings(ctx, { on: false, percent: 77, minMinor: 777 }) },
  });
  // Ohne eigene Zeile die Vorbelegung, nie die Zeile eines anderen Kontos.
  expect(repo.priceAlertSettings(c)).toEqual({ on: false, percent: 20, minMinor: 100 });
});
