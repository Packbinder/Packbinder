import { copyFileSync, cpSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { expect, test } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { openDatabase, closeDatabase } from './client';
import { runMigrations } from './migrate';
const tmp = useTmpDir(); const cleanup = useCleanup();
async function filled() {
  const dir = tmp(); copyFileSync('tests/fixtures/db/after-0003.sqlite', join(dir, 'packbinder.sqlite'));
  const db = await openDatabase(dir); cleanup(() => closeDatabase(db)); return db;
}
test('filled M3a database preserves every old column and journal row; item and set IDs cascade', async () => {
  const db = await filled(); const c = db.$client;
  const tables = ['catalog_game','catalog_set','catalog_set_key','catalog_set_import','catalog_item','catalog_source_key','catalog_price_key','catalog_alias','catalog_candidate','__drizzle_migrations'];
  const before = tables.map(t => ({ t, columns: (c.pragma(`table_info(${t})`) as { name: string }[]).map(x => x.name), rows: c.prepare(`SELECT * FROM ${t}`).all() }));
  await runMigrations(db, { migrationsDir: resolve('drizzle') });
  for (const { t, columns, rows } of before) expect(c.prepare(`SELECT ${columns.join(',')} FROM ${t}${t === '__drizzle_migrations' ? ' LIMIT 4' : ''}`).all()).toEqual(rows);
  c.prepare("UPDATE catalog_item SET id='new-i' WHERE id='i'").run();
  for (const t of ['catalog_source_key','catalog_price_key','catalog_candidate']) expect(c.prepare(`SELECT item_id FROM ${t} WHERE item_id='new-i'`).get()).toBeTruthy();
  expect(c.prepare('SELECT new_id FROM catalog_alias').get()).toEqual({new_id:'new-i'});
  c.prepare("INSERT INTO catalog_set_alias VALUES ('old-s','s','fixture','now')").run();
  c.prepare("UPDATE catalog_set SET id='new-s' WHERE id='s'").run();
  for (const t of ['catalog_item','catalog_set_key','catalog_set_import']) expect(c.prepare(`SELECT set_id FROM ${t} WHERE set_id='new-s'`).get()).toBeTruthy();
  expect(c.prepare('SELECT new_id FROM catalog_set_alias').get()).toEqual({new_id:'new-s'});
  expect(c.pragma('foreign_key_check')).toEqual([]);
});
test('keys allow multiple external IDs and price fields, including a sealed price without variant', async () => {
  const db = await filled(); await runMigrations(db, { migrationsDir: resolve('drizzle') }); const c = db.$client;
  c.prepare("INSERT INTO catalog_source_key VALUES ('i','demo-source','another')").run();
  c.prepare("INSERT INTO catalog_set_key VALUES ('s','demo-source','another-set')").run();
  c.prepare("INSERT INTO catalog_price_key VALUES ('i','plain','cardmarket','2','avg30')").run();
  c.prepare("INSERT INTO catalog_price_key VALUES ('i','','cardmarket','3','trend')").run();
  expect(c.prepare('SELECT count(*) AS n FROM catalog_price_key').get()).toEqual({n:3});
});
test('orphan after table rebuild rolls back all pending migrations and restores foreign_keys', async () => {
  const db = await filled(); const dir = tmp(); cpSync('drizzle',dir,{recursive:true});
  const journalPath = join(dir,'meta/_journal.json'); const journal = JSON.parse(readFileSync(journalPath,'utf8'));
  journal.entries.push({ idx: journal.entries.length, version:'6', when:Date.now()+100000, tag:'9999_orphan', breakpoints:true });
  writeFileSync(journalPath,JSON.stringify(journal)); writeFileSync(join(dir,'9999_orphan.sql'),"CREATE TABLE rollback_marker(id text); --> statement-breakpoint\nINSERT INTO catalog_source_key VALUES ('missing','fixture','orphan');");
  const before = db.$client.prepare('SELECT * FROM __drizzle_migrations').all();
  await expect(runMigrations(db,{migrationsDir:dir})).rejects.toThrow(/foreign|verwaist/i);
  expect(db.$client.prepare('SELECT * FROM __drizzle_migrations').all()).toEqual(before);
  expect(db.$client.prepare("SELECT name FROM sqlite_master WHERE name='rollback_marker'").get()).toBeUndefined();
  expect(db.$client.pragma('table_info(catalog_set)')).not.toEqual(expect.arrayContaining([expect.objectContaining({name:'field_origin'})]));
  expect(db.$client.pragma('foreign_keys',{simple:true})).toBe(1);
});
test('Drizzle migrate journal continues without duplicate migration application', async () => {
  const dir = tmp(); cpSync('drizzle',dir,{recursive:true}); const path=join(dir,'meta/_journal.json'); const journal=JSON.parse(readFileSync(path,'utf8')); journal.entries=journal.entries.slice(0,4); writeFileSync(path,JSON.stringify(journal));
  const db=await openDatabase(tmp()); cleanup(()=>closeDatabase(db)); migrate(db,{migrationsFolder:dir});
  const before=db.$client.prepare('SELECT * FROM __drizzle_migrations').all();
  expect((await runMigrations(db,{migrationsDir:resolve('drizzle')})).applied).toEqual(['0004_catalog_pattern', '0005_collection', '0006_pricing', '0007_catalog_alias', '0008_addons', '0009_snapshot_cost_pieces', '0010_own_product_rejected', '0011_themes', '0012_owned_since', '0013_setup_marker', '0014_currencies', '0015_own_product_review_hold', '0016_ideas', '0017_entry_status', '0018_import_manifest', '0019_import_pending', '0020_order_import_key', '0021_image_ref', '0022_entry_photo', '0023_shared_photo', '0024_entry_sale', '0025_wishlist', '0026_entry_ordered', '0027_value_rules', '0028_entry_grading', '0029_price_alerts', '0030_passkey', '0031_email_verification', '0032_catalog_correction', '0033_pending_variant_hint', '0034_monthly_report', '0035_idea_topics']);
  expect(db.$client.prepare('SELECT * FROM __drizzle_migrations LIMIT 4').all()).toEqual(before);
  expect((await runMigrations(db,{migrationsDir:resolve('drizzle')})).applied).toEqual([]);
});
