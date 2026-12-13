import { copyFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { tableSnapshot } from '../../../tests/helpers/migration';
import { closeDatabase, openDatabase } from './client';
import { runMigrations } from './migrate';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());

// Spec Preis-Hinweise §3: eine Migration. Alle Zeilen bleiben, die Einstellung beginnt aus mit den Vorbelegungen, Zielpreise leer; nur zusammen und in den Grenzen.
test('filled database before 0029 keeps every row; alerts start off, targets empty and only valid together', async () => {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  const dir = tmp(); copyFileSync('tests/fixtures/db/after-0028.sqlite', join(dir, 'packbinder.sqlite'));
  const db = await openDatabase(dir); cleanup(() => closeDatabase(db));
  const before = tableSnapshot(db);
  expect((await runMigrations(db, { migrationsDir: resolve('drizzle') })).applied).toEqual(['0029_price_alerts', '0030_passkey', '0031_email_verification', '0032_catalog_correction', '0033_pending_variant_hint', '0034_monthly_report', '0035_idea_topics']);
  for (const { name, columns, rows: oldRows } of before)
    for (const rows of [name === 'user' ? oldRows.map(row => ({ ...(row as object), email_verified: 1 })) : oldRows])
    expect(db.$client.prepare(`SELECT ${columns.map(c => `"${c}"`).join(',')} FROM "${name}" ${name === '__drizzle_migrations' ? `LIMIT ${rows.length}` : ''}`).all()).toEqual(rows);
  expect(db.$client.prepare('SELECT user_id, mode, value_rules_on, price_alerts_on, price_alert_percent, price_alert_min_minor FROM user_preference').all())
    .toEqual([{ user_id: 'fixture-m4', mode: 'dark', value_rules_on: 0, price_alerts_on: 0, price_alert_percent: 20, price_alert_min_minor: 100 }]);
  expect(db.$client.prepare('SELECT id, target_minor, target_currency FROM wishlist_item').all()).toEqual([{ id: 'fixture-wish', target_minor: null, target_currency: null }]);

  // Eine Zeile ohne Angabe der neuen Spalten bekommt die Standardwerte: drizzle-kit lässt sie beim Neuaufbau gern weg.
  const userId = 'fixture-m4';
  db.$client.prepare("UPDATE user_preference SET mode = 'light' WHERE user_id = ?").run(userId);
  db.$client.prepare('DELETE FROM user_preference WHERE user_id = ?').run(userId);
  db.$client.prepare('INSERT INTO user_preference (user_id) VALUES (?)').run(userId);
  expect(db.$client.prepare('SELECT mode, value_rules_on, price_alerts_on, price_alert_percent, price_alert_min_minor FROM user_preference').get())
    .toEqual({ mode: 'system', value_rules_on: 0, price_alerts_on: 0, price_alert_percent: 20, price_alert_min_minor: 100 });
  const setting = (percent: number, min: number) => () => db.$client.prepare('UPDATE user_preference SET price_alert_percent = ?, price_alert_min_minor = ?').run(percent, min);
  expect(setting(5, 1)).not.toThrow();
  expect(setting(500, 10_000_000)).not.toThrow();
  expect(setting(4, 100)).toThrow(/user_preference_price_alerts/);
  expect(setting(501, 100)).toThrow(/user_preference_price_alerts/);
  expect(setting(20, 0)).toThrow(/user_preference_price_alerts/);
  expect(setting(20, 10_000_001)).toThrow(/user_preference_price_alerts/);

  const target = (minor: number | null, currency: string | null) => () => db.$client.prepare('UPDATE wishlist_item SET target_minor = ?, target_currency = ?').run(minor, currency);
  expect(target(1, 'EUR')).not.toThrow();
  expect(target(10_000_000, 'USD')).not.toThrow();
  expect(target(null, null)).not.toThrow();
  expect(target(100, null)).toThrow(/wishlist_item_target/);
  expect(target(null, 'EUR')).toThrow(/wishlist_item_target/);
  expect(target(0, 'EUR')).toThrow(/wishlist_item_target/);
  expect(target(10_000_001, 'EUR')).toThrow(/wishlist_item_target/);

  // Der Neuaufbau behält den eindeutigen Index mit `coalesce` und die Verweise aufs Objekt.
  const itemId = (db.$client.prepare('SELECT item_id FROM wishlist_item').get() as { item_id: string }).item_id;
  const wish = (id: string) => () => db.$client.prepare("INSERT INTO wishlist_item (id, user_id, item_id, variant, language, created_at) VALUES (?, ?, ?, NULL, 'de', 'now')").run(id, userId, itemId);
  expect(wish('w1')).not.toThrow();
  expect(wish('w2')).toThrow(/UNIQUE/);
  const indexes = db.$client.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'wishlist_item' AND sql IS NOT NULL ORDER BY name").all() as { name: string; sql: string }[];
  expect(indexes.map(i => i.name)).toEqual(['wishlist_item_item', 'wishlist_item_unique']);
  expect(indexes[1].sql).toContain("coalesce(`variant`, '')");
  const fks = db.$client.pragma('foreign_key_list("wishlist_item")') as { table: string; on_update: string; on_delete: string }[];
  expect(fks.find(f => f.table === 'catalog_item')).toMatchObject({ on_update: 'CASCADE', on_delete: 'CASCADE' });
  expect(db.$client.pragma('foreign_key_check')).toEqual([]);
});
