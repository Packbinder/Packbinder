import { copyFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { closeDatabase, openDatabase } from './client';
import { runMigrations } from './migrate';
import { tableSnapshot } from '../../../tests/helpers/migration';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());

// Spec Verkaufen §1: Verkaufsfelder kommen als Spalten am Posten; alle Zeilen bleiben, der importierte Verkauf ohne Preis bleibt
// unbekannt (Preis und Plattform nur in der Notiz). Verkaufsfelder gelten nur bei `sold`, Beträge zwischen 0 und 10.000.000.
test('filled database before 0024 keeps every row; sale fields start empty and only sold entries take them', async () => {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  const dir = tmp(); copyFileSync('tests/fixtures/db/after-0023.sqlite', join(dir, 'packbinder.sqlite'));
  const db = await openDatabase(dir); cleanup(() => closeDatabase(db));
  const before = tableSnapshot(db);
  expect((await runMigrations(db, { migrationsDir: resolve('drizzle') })).applied).toEqual(['0024_entry_sale', '0025_wishlist', '0026_entry_ordered', '0027_value_rules', '0028_entry_grading', '0029_price_alerts', '0030_passkey', '0031_email_verification', '0032_catalog_correction', '0033_pending_variant_hint', '0034_monthly_report', '0035_idea_topics']);
  for (const { name, columns, rows: oldRows } of before)
    for (const rows of [name === 'user' ? oldRows.map(row => ({ ...(row as object), email_verified: 1 })) : oldRows])
    expect(db.$client.prepare(`SELECT ${columns.map(c => `"${c}"`).join(',')} FROM "${name}" ${name === '__drizzle_migrations' ? `LIMIT ${rows.length}` : ''}`).all()).toEqual(rows);
  const sale = db.$client.prepare('SELECT id, status, note, sale_minor, sale_currency, sale_fees_minor, sale_platform FROM collection_entry ORDER BY id').all();
  expect(sale).toEqual([
    { id: 'fixture-entry', status: 'active', note: expect.any(String), sale_minor: null, sale_currency: null, sale_fees_minor: null, sale_platform: null },
    { id: 'fixture-entry-prices', status: 'active', note: expect.any(String), sale_minor: null, sale_currency: null, sale_fees_minor: null, sale_platform: null },
    { id: 'fixture-sold', status: 'sold', note: 'Synthetic sale 12.50 EUR', sale_minor: null, sale_currency: null, sale_fees_minor: null, sale_platform: null },
  ]);
  const set = (id: string, patch: string) => () => db.$client.prepare(`UPDATE collection_entry SET ${patch} WHERE id = ?`).run(id);
  expect(set('fixture-sold', "sale_minor = 1250, sale_currency = 'EUR', sale_fees_minor = 100, sale_platform = 'Synthetic'")).not.toThrow();
  expect(set('fixture-entry', 'sale_minor = 1')).toThrow(/CHECK constraint failed: collection_entry_sale/);
  expect(set('fixture-entry', "sale_platform = 'x'")).toThrow(/collection_entry_sale/);
  expect(set('fixture-sold', 'sale_minor = -1')).toThrow(/collection_entry_sale/);
  expect(set('fixture-sold', 'sale_fees_minor = 10000001')).toThrow(/collection_entry_sale/);
  expect(set('fixture-sold', "status = 'active'")).toThrow(/collection_entry_sale/);
});
