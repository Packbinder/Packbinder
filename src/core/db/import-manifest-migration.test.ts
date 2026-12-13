import { copyFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { closeDatabase, openDatabase } from './client';
import { runMigrations } from './migrate';
import { tableSnapshot } from '../../../tests/helpers/migration';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());

// Plan Öffnen B2: das Manifest des Konto-Imports kommt an `account_state`; ältere Importe bleiben ohne Manifest, alle Zeilen bleiben.
test('filled database before 0018 keeps every row; existing account states have no import manifest', async () => {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  const dir = tmp(); copyFileSync('tests/fixtures/db/after-0017.sqlite', join(dir, 'packbinder.sqlite'));
  const db = await openDatabase(dir); cleanup(() => closeDatabase(db));
  const before = tableSnapshot(db);
  expect(before.find(t => t.name === 'collection_entry')!.rows.length).toBe(2);
  db.$client.prepare("INSERT INTO account_state (user_id, restored_export_id) VALUES ('fixture-m4', 'synthetic-import')").run();
  expect((await runMigrations(db, { migrationsDir: resolve('drizzle') })).applied).toEqual(['0018_import_manifest', '0019_import_pending', '0020_order_import_key', '0021_image_ref', '0022_entry_photo', '0023_shared_photo', '0024_entry_sale', '0025_wishlist', '0026_entry_ordered', '0027_value_rules', '0028_entry_grading', '0029_price_alerts', '0030_passkey', '0031_email_verification', '0032_catalog_correction', '0033_pending_variant_hint', '0034_monthly_report', '0035_idea_topics']);
  for (const { name, columns, rows: oldRows } of before)
    for (const rows of [name === 'user' ? oldRows.map(row => ({ ...(row as object), email_verified: 1 })) : oldRows]) if (name !== 'account_state')
    expect(db.$client.prepare(`SELECT ${columns.map(c => `"${c}"`).join(',')} FROM "${name}" ${name === '__drizzle_migrations' ? `LIMIT ${rows.length}` : ''}`).all()).toEqual(rows);
  expect(db.$client.prepare('SELECT user_id, restored_export_id, import_manifest FROM account_state').all()).toEqual([
    { user_id: 'fixture-m4', restored_export_id: 'synthetic-import', import_manifest: null }]);
});
