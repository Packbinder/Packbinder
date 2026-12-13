import { chmodSync, copyFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { sql } from 'drizzle-orm';
import { expect, test } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { spawnDatabaseProcess } from '../../../tests/helpers/child';
import { closeDatabase, openDatabase, type Db } from './client';
import { pendingMigrations, runMigrations } from './migrate';

const tmp = useTmpDir();
const cleanup = useCleanup();
const migrationsDir = resolve('drizzle');
const migrationsThree = resolve('tests/fixtures/migrations-three');
async function open(dir = tmp()) {
  const db = await openDatabase(dir);
  cleanup(() => closeDatabase(db));
  return db;
}
function filled() {
  const dir = tmp();
  copyFileSync('tests/fixtures/db/after-0000.sqlite', join(dir, 'packbinder.sqlite'));
  return dir;
}
function assertItems(db: Db) {
  expect(db.get(sql`SELECT count(*) AS n, sum(price) AS s FROM items`)).toEqual({ n: 3, s: 0 });
  expect(db.$client.pragma('integrity_check', { simple: true })).toBe('ok');
}
test('fresh database migrates and is idempotent', async () => {
  const db = await open();
  expect((await runMigrations(db, { migrationsDir })).applied.length).toBeGreaterThan(0);
  expect((await runMigrations(db, { migrationsDir })).applied).toEqual([]);
  expect(db.$client.pragma('journal_mode', { simple: true })).toBe('wal');
});
test('filled database jumps over two pending migrations', async () => {
  const db = await open(filled());
  expect((await runMigrations(db, { migrationsDir: migrationsThree })).applied).toEqual(['0001_price', '0002_backfill']);
  assertItems(db);
});
test('not writable data dir fails clearly', async () => {
  const dir = tmp();
  chmodSync(dir, 0o500);
  cleanup(() => chmodSync(dir, 0o700));
  await expect(openDatabase(dir)).rejects.toThrow(/nicht beschreibbar/);
});
test('process killed during migration rolls back the entire pending batch', async () => {
  const dir = filled();
  const { exited } = spawnDatabaseProcess(dir, migrationsThree, 'UPDATE items SET price = 0;');
  expect(await exited).toEqual([null, 'SIGKILL']);
  const db = await open(dir);
  expect((db.$client.pragma('table_info(items)') as { name: string }[]).some(column => column.name === 'price')).toBe(false);
  expect(db.get(sql`SELECT count(*) AS n FROM items`)).toEqual({ n: 3 });
  expect(db.get(sql`SELECT count(*) AS n FROM __drizzle_migrations`)).toEqual({ n: 1 });
  expect((await runMigrations(db, { migrationsDir: migrationsThree })).applied).toEqual(['0001_price', '0002_backfill']);
  assertItems(db);
});

test('all filled app fixtures migrate to the current schema preserving their data', async () => {
  const dir = tmp();
  copyFileSync('tests/fixtures/db/after-instance-meta.sqlite', join(dir, 'packbinder.sqlite'));
  const db = await open(dir);
  expect((await runMigrations(db, { migrationsDir })).applied).toEqual(['0001_job_run', '0002_auth', '0003_catalog', '0004_catalog_pattern', '0005_collection', '0006_pricing', '0007_catalog_alias', '0008_addons', '0009_snapshot_cost_pieces', '0010_own_product_rejected', '0011_themes', '0012_owned_since', '0013_setup_marker', '0014_currencies', '0015_own_product_review_hold', '0016_ideas', '0017_entry_status', '0018_import_manifest', '0019_import_pending', '0020_order_import_key', '0021_image_ref', '0022_entry_photo', '0023_shared_photo', '0024_entry_sale', '0025_wishlist', '0026_entry_ordered', '0027_value_rules', '0028_entry_grading', '0029_price_alerts', '0030_passkey', '0031_email_verification', '0032_catalog_correction', '0033_pending_variant_hint', '0034_monthly_report', '0035_idea_topics']);
  expect(db.get(sql`SELECT value FROM instance_meta WHERE key = 'fixture'`)).toEqual({ value: 'preserved' });
  expect(db.get(sql`SELECT count(*) AS n FROM job_run`)).toEqual({ n: 0 });
  expect(db.$client.pragma('integrity_check', { simple: true })).toBe('ok');
});
test('old database with job data migrates to the auth schema', async () => {
  const dir = tmp();
  copyFileSync('tests/fixtures/db/after-0001.sqlite', join(dir, 'packbinder.sqlite'));
  const db = await open(dir);
  expect((await runMigrations(db, { migrationsDir })).applied).toEqual(['0002_auth', '0003_catalog', '0004_catalog_pattern', '0005_collection', '0006_pricing', '0007_catalog_alias', '0008_addons', '0009_snapshot_cost_pieces', '0010_own_product_rejected', '0011_themes', '0012_owned_since', '0013_setup_marker', '0014_currencies', '0015_own_product_review_hold', '0016_ideas', '0017_entry_status', '0018_import_manifest', '0019_import_pending', '0020_order_import_key', '0021_image_ref', '0022_entry_photo', '0023_shared_photo', '0024_entry_sale', '0025_wishlist', '0026_entry_ordered', '0027_value_rules', '0028_entry_grading', '0029_price_alerts', '0030_passkey', '0031_email_verification', '0032_catalog_correction', '0033_pending_variant_hint', '0034_monthly_report', '0035_idea_topics']);
  expect(db.get(sql`SELECT job_id, status, message FROM job_run`)).toEqual({ job_id: 'fixture', status: 'ok', message: 'preserved' });
  expect(db.get(sql`SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name IN ('user', 'session', 'account', 'verification')`)).toEqual({ n: 4 });
  expect(db.$client.pragma('integrity_check', { simple: true })).toBe('ok');
});

test('auth fixture upgrades with its existing account intact', async () => {
  const dir = tmp();
  copyFileSync('tests/fixtures/db/after-0002.sqlite', join(dir, 'packbinder.sqlite'));
  const db = await open(dir);
  expect((await runMigrations(db, { migrationsDir })).applied).toEqual(['0003_catalog', '0004_catalog_pattern', '0005_collection', '0006_pricing', '0007_catalog_alias', '0008_addons', '0009_snapshot_cost_pieces', '0010_own_product_rejected', '0011_themes', '0012_owned_since', '0013_setup_marker', '0014_currencies', '0015_own_product_review_hold', '0016_ideas', '0017_entry_status', '0018_import_manifest', '0019_import_pending', '0020_order_import_key', '0021_image_ref', '0022_entry_photo', '0023_shared_photo', '0024_entry_sale', '0025_wishlist', '0026_entry_ordered', '0027_value_rules', '0028_entry_grading', '0029_price_alerts', '0030_passkey', '0031_email_verification', '0032_catalog_correction', '0033_pending_variant_hint', '0034_monthly_report', '0035_idea_topics']);
  expect(db.$client.prepare('SELECT id, role FROM user').all()).toEqual([{ id: 'fixture', role: 'admin' }]);
  expect(db.$client.pragma('integrity_check', { simple: true })).toBe('ok');
});

// Betreiber-Befehle ohne App (Konto-Import) prüfen, ob die Datenbank auf dem Stand des Images ist, und migrieren nicht selbst.
test('pendingMigrations names open migrations without changing the database', async () => {
  const db = await open();
  expect(pendingMigrations(db, { migrationsDir: migrationsThree })).toEqual(['0000_items', '0001_price', '0002_backfill']);
  expect(db.$client.prepare("SELECT name FROM sqlite_master WHERE name = '__drizzle_migrations'").get()).toBeUndefined();
  await runMigrations(db, { migrationsDir: migrationsThree });
  expect(pendingMigrations(db, { migrationsDir: migrationsThree })).toEqual([]);
});
