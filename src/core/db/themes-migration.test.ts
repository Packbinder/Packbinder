import { copyFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { useTmpDir, useCleanup } from '../../../tests/helpers/tmp';
import { openDatabase, closeDatabase } from './client';
import { runMigrations } from './migrate';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());
// M5d: `user_theme` und `user_preference` kommen leer dazu; alle bisherigen Zeilen bleiben.
test('filled M5c2 database keeps every row; theme tables start empty', async () => {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  const dir = tmp(); copyFileSync('tests/fixtures/db/after-0010.sqlite', join(dir, 'packbinder.sqlite'));
  const db = await openDatabase(dir); cleanup(() => closeDatabase(db));
  const tables = db.$client.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[];
  const before = tables.map(({ name }) => ({ name, columns: (db.$client.pragma(`table_info("${name}")`) as { name: string }[]).map(c => c.name), rows: db.$client.prepare(`SELECT * FROM "${name}"`).all() }));
  expect((await runMigrations(db, { migrationsDir: resolve('drizzle') })).applied).toEqual(['0011_themes', '0012_owned_since', '0013_setup_marker', '0014_currencies', '0015_own_product_review_hold', '0016_ideas', '0017_entry_status', '0018_import_manifest', '0019_import_pending', '0020_order_import_key', '0021_image_ref', '0022_entry_photo', '0023_shared_photo', '0024_entry_sale', '0025_wishlist', '0026_entry_ordered', '0027_value_rules', '0028_entry_grading', '0029_price_alerts', '0030_passkey', '0031_email_verification', '0032_catalog_correction', '0033_pending_variant_hint', '0034_monthly_report', '0035_idea_topics']);
  for (const { name, columns, rows: oldRows } of before)
    for (const rows of [name === 'user' ? oldRows.map(row => ({ ...(row as object), email_verified: 1 })) : oldRows]) expect(db.$client.prepare(`SELECT ${columns.map(c => `"${c}"`).join(',')} FROM "${name}" ${name === '__drizzle_migrations' ? 'LIMIT 11' : name === 'instance_meta' ? "WHERE key NOT IN ('setup_completed_at', 'setup_profile_notice')" : ''}`).all()).toEqual(rows);
  expect(db.$client.prepare('SELECT count(*) AS n FROM user_theme').get()).toEqual({ n: 0 });
  expect(db.$client.prepare('SELECT count(*) AS n FROM user_preference').get()).toEqual({ n: 0 });
  expect(() => db.$client.prepare("INSERT INTO user_preference (user_id, mode) VALUES ('fixture-m4', 'sepia')").run()).toThrow(/CHECK/);
});
