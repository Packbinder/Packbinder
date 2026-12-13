import { copyFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, test } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { openDatabase, closeDatabase } from './client';
import { runMigrations } from './migrate';
const tmp = useTmpDir(); const cleanup = useCleanup();
test('0031 confirms all existing accounts and preserves their identity', async () => {
  const dir = tmp(); copyFileSync('tests/fixtures/db/after-0030.sqlite', join(dir, 'packbinder.sqlite'));
  const db = await openDatabase(dir); cleanup(() => closeDatabase(db));
  const before = db.$client.prepare('SELECT id, email FROM user').all();
  expect(before.length).toBeGreaterThan(0);
  expect((await runMigrations(db, { migrationsDir: resolve('drizzle') })).applied).toEqual(['0031_email_verification', '0032_catalog_correction', '0033_pending_variant_hint', '0034_monthly_report', '0035_idea_topics']);
  expect(db.$client.prepare('SELECT id, email FROM user').all()).toEqual(before);
  expect(db.$client.prepare('SELECT 1 FROM user WHERE email_verified != 1').all()).toEqual([]);
});
