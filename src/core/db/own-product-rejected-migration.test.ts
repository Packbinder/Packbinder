import { copyFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { useTmpDir, useCleanup } from '../../../tests/helpers/tmp';
import { openDatabase, closeDatabase } from './client';
import { runMigrations } from './migrate';
import { tableSnapshot } from '../../../tests/helpers/migration';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());
// M5c2: `own_product.rejected_at` kommt nullable dazu; bestehende eigene Produkte bleiben offen (nicht abgelehnt).
test('filled M5b1 database keeps every row; existing own products start without rejection', async () => {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  const dir = tmp(); copyFileSync('tests/fixtures/db/after-0009.sqlite', join(dir, 'packbinder.sqlite'));
  const db = await openDatabase(dir); cleanup(() => closeDatabase(db));
  const before = tableSnapshot(db);
  expect((await runMigrations(db, { migrationsDir: resolve('drizzle') })).applied).toEqual(['0010_own_product_rejected', '0011_themes', '0012_owned_since', '0013_setup_marker', '0014_currencies', '0015_own_product_review_hold', '0016_ideas', '0017_entry_status', '0018_import_manifest', '0019_import_pending', '0020_order_import_key', '0021_image_ref', '0022_entry_photo', '0023_shared_photo', '0024_entry_sale', '0025_wishlist', '0026_entry_ordered', '0027_value_rules', '0028_entry_grading', '0029_price_alerts', '0030_passkey', '0031_email_verification', '0032_catalog_correction', '0033_pending_variant_hint', '0034_monthly_report', '0035_idea_topics']);
  for (const { name, columns, rows: oldRows } of before)
    for (const rows of [name === 'user' ? oldRows.map(row => ({ ...(row as object), email_verified: 1 })) : oldRows]) expect(db.$client.prepare(`SELECT ${columns.map(c => `"${c}"`).join(',')} FROM "${name}" ${name === '__drizzle_migrations' ? 'LIMIT 10' : name === 'instance_meta' ? "WHERE key NOT IN ('setup_completed_at', 'setup_profile_notice')" : ''}`).all()).toEqual(rows);
  expect(db.$client.prepare('SELECT id, state, rejected_at FROM own_product').all()).toEqual([{ id: 'u_fixture', state: 'private', rejected_at: null }]);
});
