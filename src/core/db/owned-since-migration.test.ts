import { copyFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { useTmpDir, useCleanup } from '../../../tests/helpers/tmp';
import { openDatabase, closeDatabase } from './client';
import { runMigrations } from './migrate';
import { itemPriceHistory } from '../pricing/visibility';
import { tableSnapshot } from '../../../tests/helpers/migration';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());
// Preise Teil 2 (Nachbesserung H2): `collection_entry.owned_since` kommt dazu. Bestehende Posten bekommen den Zeitpunkt der Migration,
// nie `created_at`: das kann aus einer Exportdatei oder einem früheren Variantenwechsel stammen (Entscheid Orchestrator 24.10.2026).
test('filled database before 0012 keeps every row; existing entries own since the migration', async () => {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  const dir = tmp(); copyFileSync('tests/fixtures/db/after-0011.sqlite', join(dir, 'packbinder.sqlite'));
  const db = await openDatabase(dir); cleanup(() => closeDatabase(db));
  const before = tableSnapshot(db);
  const entries = db.$client.prepare('SELECT id, created_at FROM collection_entry ORDER BY id').all() as { id: string; created_at: string }[];
  expect(entries.length).toBeGreaterThan(0);
  const started = new Date().toISOString();
  expect((await runMigrations(db, { migrationsDir: resolve('drizzle') })).applied).toEqual(['0012_owned_since', '0013_setup_marker', '0014_currencies', '0015_own_product_review_hold', '0016_ideas', '0017_entry_status', '0018_import_manifest', '0019_import_pending', '0020_order_import_key', '0021_image_ref', '0022_entry_photo', '0023_shared_photo', '0024_entry_sale', '0025_wishlist', '0026_entry_ordered', '0027_value_rules', '0028_entry_grading', '0029_price_alerts', '0030_passkey', '0031_email_verification', '0032_catalog_correction', '0033_pending_variant_hint', '0034_monthly_report', '0035_idea_topics']);
  for (const { name, columns, rows: oldRows } of before)
    for (const rows of [name === 'user' ? oldRows.map(row => ({ ...(row as object), email_verified: 1 })) : oldRows]) expect(db.$client.prepare(`SELECT ${columns.map(c => `"${c}"`).join(',')} FROM "${name}" ${name === '__drizzle_migrations' ? 'LIMIT 12' : name === 'instance_meta' ? "WHERE key NOT IN ('setup_completed_at', 'setup_profile_notice')" : ''}`).all()).toEqual(rows);
  const owned = db.$client.prepare('SELECT id, owned_since FROM collection_entry ORDER BY id').all() as { id: string; owned_since: string }[];
  expect(owned.map(o => o.id)).toEqual(entries.map(e => e.id));
  for (const o of owned) { expect(o.owned_since >= started).toBe(true); expect(o.owned_since <= new Date().toISOString()).toBe(true); }
  // Eine Zeile ohne gesetzten Wert (nur roh in SQL) gibt nie Verlauf vor ihrer Anlage frei: der Standard liegt in der Zukunft.
  const [first] = entries;
  db.$client.prepare("INSERT INTO collection_entry (id, user_id, item_id, own_product_id, quantity, language, variant, condition, created_at, updated_at) SELECT 'raw', user_id, item_id, own_product_id, 1, language, variant, condition, created_at, updated_at FROM collection_entry WHERE id = ?").run(first.id);
  expect(db.$client.prepare("SELECT owned_since FROM collection_entry WHERE id = 'raw'").pluck().get()).toBe('9999-12-31T00:00:00.000Z');
});

// Upgrade-Regression: ein vor dem Update wiederhergestellter Posten mit `createdAt` 2020 (oder ein früherer Variantenwechsel)
// bekommt nach der Migration keinen Verlauf vor dem Migrationszeitpunkt; die alten Punkte (Altadapter) bleiben verborgen.
test('a restored or re-varianted entry from before the update sees no history before the migration', async () => {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  const dir = tmp(); copyFileSync('tests/fixtures/db/after-0011.sqlite', join(dir, 'packbinder.sqlite'));
  const db = await openDatabase(dir); cleanup(() => closeDatabase(db));
  db.$client.prepare("UPDATE collection_entry SET created_at = '2020-01-01T00:00:00.000Z', updated_at = '2026-10-20T00:00:00.000Z' WHERE id = 'fixture-entry-prices'").run();
  await runMigrations(db, { migrationsDir: resolve('drizzle') });
  const history = itemPriceHistory({ userId: 'fixture-m4', role: 'user', db }, 'i', 'plain', { now: new Date('2026-10-23T12:00:00Z'), timezone: 'UTC' });
  expect(history?.series.length).toBeGreaterThan(0);
  for (const series of history!.series) expect({ periods: series.periods, points: series.points, okDays: series.okDays }).toEqual({ periods: [], points: [], okDays: [] });
});
