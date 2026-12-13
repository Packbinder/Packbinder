import { copyFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { closeDatabase, openDatabase } from './client';
import { runMigrations } from './migrate';
import { tableSnapshot } from '../../../tests/helpers/migration';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());

// Nachtrag Abgleich §2: die Liste „Zu klären“ kommt als eigene Nutzertabelle; alle Zeilen bleiben, die Liste beginnt leer.
test('filled database before 0019 keeps every row; the pending list starts empty and rejects invalid rows', async () => {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  const dir = tmp(); copyFileSync('tests/fixtures/db/after-0018.sqlite', join(dir, 'packbinder.sqlite'));
  const db = await openDatabase(dir); cleanup(() => closeDatabase(db));
  const before = tableSnapshot(db);
  expect(before.find(t => t.name === 'collection_entry')!.rows.length).toBe(2);
  expect((await runMigrations(db, { migrationsDir: resolve('drizzle') })).applied).toEqual(['0019_import_pending', '0020_order_import_key', '0021_image_ref', '0022_entry_photo', '0023_shared_photo', '0024_entry_sale', '0025_wishlist', '0026_entry_ordered', '0027_value_rules', '0028_entry_grading', '0029_price_alerts', '0030_passkey', '0031_email_verification', '0032_catalog_correction', '0033_pending_variant_hint', '0034_monthly_report', '0035_idea_topics']);
  for (const { name, columns, rows: oldRows } of before)
    for (const rows of [name === 'user' ? oldRows.map(row => ({ ...(row as object), email_verified: 1 })) : oldRows])
    expect(db.$client.prepare(`SELECT ${columns.map(c => `"${c}"`).join(',')} FROM "${name}" ${name === '__drizzle_migrations' ? `LIMIT ${rows.length}` : ''}`).all()).toEqual(rows);
  expect(db.$client.prepare('SELECT count(*) n FROM import_pending').get()).toEqual({ n: 0 });
  const insert = (patch: string) => db.$client.prepare(`INSERT INTO import_pending (id, user_id, reason, kind, name, quantity, created_at, status) VALUES (${patch})`);
  expect(() => insert("'p1', 'fixture-m4', 'unmatched-no-id', 'card', 'Synthetic', 1, 'now', 'lent'").run()).toThrow(/CHECK/);
  expect(() => insert("'p2', 'fixture-m4', 'unmatched-no-id', 'card', 'Synthetic', -1, 'now', 'active'").run()).toThrow(/CHECK/);
  insert("'p3', 'fixture-m4', 'unmatched-no-id', 'card', 'Synthetic', 0, 'now', 'sold'").run();
});
