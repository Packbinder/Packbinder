import { copyFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, test } from 'vitest';
import { useTmpDir, useCleanup } from '../../../tests/helpers/tmp';
import { openDatabase, closeDatabase } from './client';
import { runMigrations } from './migrate';
import { tableSnapshot } from '../../../tests/helpers/migration';
const tmp = useTmpDir(); const cleanup = useCleanup();
test('filled M4b database preserves every row and releases retired print identity for alias target', async () => {
  const dir = tmp(); copyFileSync('tests/fixtures/db/after-0006.sqlite', join(dir, 'packbinder.sqlite'));
  const db = await openDatabase(dir); cleanup(() => closeDatabase(db));
  const before = tableSnapshot(db);
  expect((await runMigrations(db, { migrationsDir: resolve('drizzle') })).applied).toEqual(['0007_catalog_alias', '0008_addons', '0009_snapshot_cost_pieces', '0010_own_product_rejected', '0011_themes', '0012_owned_since', '0013_setup_marker', '0014_currencies', '0015_own_product_review_hold', '0016_ideas', '0017_entry_status', '0018_import_manifest', '0019_import_pending', '0020_order_import_key', '0021_image_ref', '0022_entry_photo', '0023_shared_photo', '0024_entry_sale', '0025_wishlist', '0026_entry_ordered', '0027_value_rules', '0028_entry_grading', '0029_price_alerts', '0030_passkey', '0031_email_verification', '0032_catalog_correction', '0033_pending_variant_hint', '0034_monthly_report', '0035_idea_topics']);
  for (const { name, columns, rows: oldRows } of before)
    for (const rows of [name === 'user' ? oldRows.map(row => ({ ...(row as object), email_verified: 1 })) : oldRows]) expect(db.$client.prepare(`SELECT ${columns.map(c => `"${c}"`).join(',')} FROM "${name}" ${name === '__drizzle_migrations' ? 'LIMIT 7' : name === 'instance_meta' ? "WHERE key NOT IN ('setup_completed_at', 'setup_profile_notice')" : ''}`).all()).toEqual(rows);
  expect(db.$client.pragma('foreign_key_check')).toEqual([]);
  const index = db.$client.prepare("SELECT sql FROM sqlite_master WHERE name='catalog_print_identity'").get() as { sql: string };
  expect(index.sql).toContain("status = 'active'");
  const plan = db.$client.prepare("EXPLAIN QUERY PLAN SELECT id FROM catalog_item WHERE game_id=? AND kind='card' AND id NOT IN (SELECT old_id FROM catalog_alias) AND set_id=? AND number_key=?").all('demo-game', 'synthetic', '1') as { detail: string }[];
  expect(plan.some(step => step.detail.includes('catalog_print_lookup (game_id=? AND set_id=? AND number_key=?)'))).toBe(true);
});
