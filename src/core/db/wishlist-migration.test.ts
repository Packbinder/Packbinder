import { copyFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { tableSnapshot } from '../../../tests/helpers/migration';
import { closeDatabase, openDatabase } from './client';
import { runMigrations } from './migrate';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());

// Spec Wunschliste §1: neue Nutzertabelle, alle Zeilen bleiben, `NULL` zählt im eindeutigen Index als eigener Wert.
test('filled database before 0025 keeps every row; wishlist_item starts empty and rejects doubles with NULL traits', async () => {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  const dir = tmp(); copyFileSync('tests/fixtures/db/after-0024.sqlite', join(dir, 'packbinder.sqlite'));
  const db = await openDatabase(dir); cleanup(() => closeDatabase(db));
  const before = tableSnapshot(db);
  expect((await runMigrations(db, { migrationsDir: resolve('drizzle') })).applied).toEqual(['0025_wishlist', '0026_entry_ordered', '0027_value_rules', '0028_entry_grading', '0029_price_alerts', '0030_passkey', '0031_email_verification', '0032_catalog_correction', '0033_pending_variant_hint', '0034_monthly_report', '0035_idea_topics']);
  for (const { name, columns, rows: oldRows } of before)
    for (const rows of [name === 'user' ? oldRows.map(row => ({ ...(row as object), email_verified: 1 })) : oldRows])
    expect(db.$client.prepare(`SELECT ${columns.map(c => `"${c}"`).join(',')} FROM "${name}" ${name === '__drizzle_migrations' ? `LIMIT ${rows.length}` : ''}`).all()).toEqual(rows);
  expect(db.$client.prepare('SELECT * FROM wishlist_item').all()).toEqual([]);
  const userId = (db.$client.prepare('SELECT id FROM user LIMIT 1').get() as { id: string }).id;
  const itemId = (db.$client.prepare('SELECT id FROM catalog_item LIMIT 1').get() as { id: string }).id;
  const insert = (id: string, variant: string | null, language: string | null) =>
    db.$client.prepare('INSERT INTO wishlist_item (id, user_id, item_id, variant, language, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, userId, itemId, variant, language, '2026-11-01T00:00:00.000Z');
  insert('w1', null, null);
  expect(() => insert('w2', null, null)).toThrow(/UNIQUE/);
  expect(() => insert('w3', 'plain', null)).not.toThrow();
  expect(() => insert('w4', 'plain', 'en')).not.toThrow();
  expect(() => insert('w5', 'plain', 'en')).toThrow(/UNIQUE/);
  // Das Objekt nennt eine neue ID: der Wunsch folgt; das Objekt verschwindet: der Wunsch auch.
  db.$client.pragma('foreign_keys = ON');
  const fks = db.$client.pragma('foreign_key_list("wishlist_item")') as { table: string; on_update: string; on_delete: string }[];
  expect(fks.find(f => f.table === 'catalog_item')).toMatchObject({ on_update: 'CASCADE', on_delete: 'CASCADE' });
});
