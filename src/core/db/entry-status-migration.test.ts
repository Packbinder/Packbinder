import { copyFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { closeDatabase, openDatabase } from './client';
import { runMigrations } from './migrate';
import { tableSnapshot } from '../../../tests/helpers/migration';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());

// Plan Öffnen O1: Status, Datum, Herkunft und „von Hand“ kommen an den Posten; der Bestand wird `active`, alle Zeilen bleiben.
test('filled database before 0017 keeps every row; entries become active without origin', async () => {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  const dir = tmp(); copyFileSync('tests/fixtures/db/after-0016.sqlite', join(dir, 'packbinder.sqlite'));
  const db = await openDatabase(dir); cleanup(() => closeDatabase(db));
  const before = tableSnapshot(db);
  expect(before.find(t => t.name === 'collection_entry')!.rows.length).toBe(2);
  expect((await runMigrations(db, { migrationsDir: resolve('drizzle') })).applied).toEqual(['0017_entry_status', '0018_import_manifest', '0019_import_pending', '0020_order_import_key', '0021_image_ref', '0022_entry_photo', '0023_shared_photo', '0024_entry_sale', '0025_wishlist', '0026_entry_ordered', '0027_value_rules', '0028_entry_grading', '0029_price_alerts', '0030_passkey', '0031_email_verification', '0032_catalog_correction', '0033_pending_variant_hint', '0034_monthly_report', '0035_idea_topics']);
  for (const { name, columns, rows: oldRows } of before)
    for (const rows of [name === 'user' ? oldRows.map(row => ({ ...(row as object), email_verified: 1 })) : oldRows]) expect(db.$client.prepare(`SELECT ${columns.map(c => `"${c}"`).join(',')} FROM "${name}" ${name === '__drizzle_migrations' ? `LIMIT ${rows.length}` : ''}`).all()).toEqual(rows);
  expect(db.$client.prepare('SELECT id, status, status_at, opened_from_entry_id, purchase_manual FROM collection_entry ORDER BY id').all()).toEqual([
    { id: 'fixture-entry', status: 'active', status_at: null, opened_from_entry_id: null, purchase_manual: 0 },
    { id: 'fixture-entry-prices', status: 'active', status_at: null, opened_from_entry_id: null, purchase_manual: 0 }]);
  // Status nur aus der festen Liste, kein Selbstverweis; der Verweis auf einen gelöschten Posten wird leer.
  const insert = db.$client.prepare(`INSERT INTO collection_entry (id, user_id, own_product_id, quantity, language, condition, created_at, updated_at, owned_since, status, opened_from_entry_id)
    VALUES (?, 'fixture-m4', 'u_fixture', 1, 'en', 'sealed', 'x', 'x', 'x', ?, ?)`);
  expect(() => insert.run('bad', 'geöffnet', null)).toThrow(/CHECK/);
  expect(() => insert.run('self', 'active', 'self')).toThrow(/CHECK/);
  db.$client.pragma('foreign_keys = ON');
  db.$client.prepare("UPDATE collection_entry SET status = 'opened', status_at = '2026-10-28' WHERE id = 'fixture-entry'").run();
  insert.run('child', 'active', 'fixture-entry');
  db.$client.prepare("DELETE FROM collection_entry WHERE id = 'fixture-entry'").run();
  expect(db.$client.prepare("SELECT opened_from_entry_id FROM collection_entry WHERE id = 'child'").pluck().get()).toBeNull();
});
