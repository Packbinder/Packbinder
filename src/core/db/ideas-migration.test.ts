import { copyFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { closeDatabase, openDatabase } from './client';
import { runMigrations } from './migrate';
import { ideasEnabled } from '../ideas/ideas';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());

// Plan Umzug Teil 3, I1: Ideen, Vorschläge und Stimmen kommen leer dazu; alle bisherigen Zeilen bleiben, der Schalter ist aus.
test('filled database before 0016 keeps every row; idea tables start empty and ideas stay off', async () => {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  const dir = tmp(); copyFileSync('tests/fixtures/db/after-0015.sqlite', join(dir, 'packbinder.sqlite'));
  const db = await openDatabase(dir); cleanup(() => closeDatabase(db));
  const tables = db.$client.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[];
  const before = tables.map(({ name }) => ({ name, columns: (db.$client.pragma(`table_info("${name}")`) as { name: string }[]).map(c => c.name), rows: db.$client.prepare(`SELECT * FROM "${name}"`).all() }));
  expect(before.find(t => t.name === 'collection_entry')!.rows.length).toBeGreaterThan(0);
  expect((await runMigrations(db, { migrationsDir: resolve('drizzle') })).applied).toEqual(['0016_ideas', '0017_entry_status', '0018_import_manifest', '0019_import_pending', '0020_order_import_key', '0021_image_ref', '0022_entry_photo', '0023_shared_photo', '0024_entry_sale', '0025_wishlist', '0026_entry_ordered', '0027_value_rules', '0028_entry_grading', '0029_price_alerts', '0030_passkey', '0031_email_verification', '0032_catalog_correction', '0033_pending_variant_hint', '0034_monthly_report', '0035_idea_topics']);
  for (const { name, columns, rows: oldRows } of before)
    for (const rows of [name === 'user' ? oldRows.map(row => ({ ...(row as object), email_verified: 1 })) : oldRows]) expect(db.$client.prepare(`SELECT ${columns.map(c => `"${c}"`).join(',')} FROM "${name}" ${name === '__drizzle_migrations' ? 'LIMIT 16' : ''}`).all()).toEqual(rows);
  for (const table of ['idea', 'idea_proposal', 'idea_vote']) expect(db.$client.prepare(`SELECT count(*) FROM "${table}"`).pluck().get()).toBe(0);
  expect(ideasEnabled(db)).toBe(false);
  // Status und Sprache nimmt die Datenbank nur aus der festen Liste; eine Idee braucht mindestens einen Titel.
  expect(() => db.$client.prepare("INSERT INTO idea (id, title_de, status, created_at, updated_at) VALUES ('i', 't', 'offen', 'x', 'x')").run()).toThrow(/CHECK/);
  expect(() => db.$client.prepare("INSERT INTO idea (id, status, created_at, updated_at) VALUES ('i', 'open', 'x', 'x')").run()).toThrow(/CHECK/);
  const user = db.$client.prepare('SELECT id FROM user LIMIT 1').pluck().get() as string;
  expect(() => db.$client.prepare("INSERT INTO idea_proposal (id, user_id, locale, title, body, state, created_at) VALUES ('p', ?, 'fr', 't', '', 'pending', 'x')").run(user)).toThrow(/CHECK/);
});
