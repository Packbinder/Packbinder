import { copyFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { closeDatabase, openDatabase } from './client';
import { runMigrations } from './migrate';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());

// Spec Bilder B4: eigene Fotos und die ID-Abbildung kommen als neue Nutzertabellen; alle Zeilen bleiben, beide beginnen leer.
test('filled database before 0022 keeps every row; photo tables start empty and follow their entry', async () => {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  const dir = tmp(); copyFileSync('tests/fixtures/db/after-0021.sqlite', join(dir, 'packbinder.sqlite'));
  const db = await openDatabase(dir); cleanup(() => closeDatabase(db));
  const tables = db.$client.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[];
  const before = tables.map(({ name }) => ({ name, columns: (db.$client.pragma(`table_info("${name}")`) as { name: string }[]).map(c => c.name), rows: db.$client.prepare(`SELECT * FROM "${name}"`).all() }));
  expect((await runMigrations(db, { migrationsDir: resolve('drizzle') })).applied).toEqual(['0022_entry_photo', '0023_shared_photo', '0024_entry_sale', '0025_wishlist', '0026_entry_ordered', '0027_value_rules', '0028_entry_grading', '0029_price_alerts', '0030_passkey', '0031_email_verification', '0032_catalog_correction', '0033_pending_variant_hint', '0034_monthly_report', '0035_idea_topics']);
  for (const { name, columns, rows: oldRows } of before)
    for (const rows of [name === 'user' ? oldRows.map(row => ({ ...(row as object), email_verified: 1 })) : oldRows])
    expect(db.$client.prepare(`SELECT ${columns.map(c => `"${c}"`).join(',')} FROM "${name}" ${name === '__drizzle_migrations' ? `LIMIT ${rows.length}` : ''}`).all()).toEqual(rows);
  expect(db.$client.prepare('SELECT (SELECT count(*) FROM entry_photo) + (SELECT count(*) FROM photo_restore) AS n').get()).toEqual({ n: 0 });
  db.$client.prepare("INSERT INTO entry_photo (entry_id, user_id, hash, bytes, created_at) VALUES ('fixture-entry', 'fixture-m4', 'h', 1, 'now')").run();
  db.$client.prepare("INSERT INTO photo_restore (user_id, old_entry_id, new_entry_id, created_at) VALUES ('fixture-m4', 'old', 'fixture-entry', 'now')").run();
  db.$client.prepare("DELETE FROM collection_entry WHERE id = 'fixture-entry'").run();
  expect(db.$client.prepare('SELECT (SELECT count(*) FROM entry_photo) + (SELECT count(*) FROM photo_restore) AS n').get()).toEqual({ n: 0 });
});
