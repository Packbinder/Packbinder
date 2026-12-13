import { copyFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { closeDatabase, openDatabase } from './client';
import { runMigrations } from './migrate';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());

// Plan Preise T4.4 (Spec §7.5, §7.7): eine Migration für Teil 4. Bestehende Posten haben ihren Kaufpreis in EUR, alte Tagesstände
// bleiben ohne Währungsanteile (gelten als EUR), die Kontowährung beginnt leer (Vorbelegung nach Land).
test('filled database before 0014 keeps every row; purchases stay EUR, old snapshots without currencies, account currency empty', async () => {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  const dir = tmp(); copyFileSync('tests/fixtures/db/after-0013.sqlite', join(dir, 'packbinder.sqlite'));
  const db = await openDatabase(dir); cleanup(() => closeDatabase(db));
  const tables = db.$client.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[];
  const before = tables.map(({ name }) => ({ name, rows: db.$client.prepare(`SELECT * FROM "${name}"`).all() as Record<string, unknown>[] }));
  expect(before.find(t => t.name === 'collection_entry')!.rows.length).toBeGreaterThan(0);
  expect(before.find(t => t.name === 'collection_snapshot')!.rows.length).toBeGreaterThan(0);
  expect((await runMigrations(db, { migrationsDir: resolve('drizzle') })).applied).toEqual(['0014_currencies', '0015_own_product_review_hold', '0016_ideas', '0017_entry_status', '0018_import_manifest', '0019_import_pending', '0020_order_import_key', '0021_image_ref', '0022_entry_photo', '0023_shared_photo', '0024_entry_sale', '0025_wishlist', '0026_entry_ordered', '0027_value_rules', '0028_entry_grading', '0029_price_alerts', '0030_passkey', '0031_email_verification', '0032_catalog_correction', '0033_pending_variant_hint', '0034_monthly_report', '0035_idea_topics']);
  for (const { name, rows } of before) {
    const after = db.$client.prepare(`SELECT * FROM "${name}" ${name === '__drizzle_migrations' ? 'LIMIT 14' : ''}`).all() as Record<string, unknown>[];
    // 0017 (Öffnen O1): Bestand wird `active`, ohne Herkunft, nicht von Hand; 0024 (Verkaufen): ohne Verkaufsfelder.
    if (name === 'user') expect(after).toEqual(rows.map(r => ({ ...r, email_verified: 1 })));
    else if (name === 'collection_entry') expect(after).toEqual(rows.map(r => ({ ...r, status: 'active', status_at: null, opened_from_entry_id: null, purchase_manual: 0,
      sale_minor: null, sale_currency: null, sale_fees_minor: null, sale_platform: null, grade_company: null, grade_label: null, grade_cert: null })));
    else if (name === 'collection_snapshot') expect(after).toEqual(rows.map(r => ({ ...r, currencies: null })));
    // 0015 ergänzt die Zurückhaltung importierter eigener Produkte (Umzug PKMN Studio); bestehende sind nicht zurückgehalten.
    else if (name === 'own_product') expect(after).toEqual(rows.map(r => ({ ...r, review_held_at: null })));
    // 0020 (Bilder B1b): Bildverweis leer, Kartendaten auf Stand 0.
    else if (name === 'catalog_item') expect(after).toEqual(rows.map(r => ({ ...(r as object), image_ref: null })));
    else if (name === 'catalog_set_import') expect(after).toEqual(rows.map(r => ({ ...(r as object), details_version: 0 })));
    else expect(after).toEqual(rows);
  }
  expect(db.$client.prepare('SELECT DISTINCT purchase_currency FROM collection_entry').pluck().all()).toEqual(['EUR']);
  expect(db.$client.prepare('SELECT count(*) FROM account_currency').pluck().get()).toBe(0);
  expect(db.$client.prepare("SELECT name FROM pragma_index_list('catalog_price_key')").pluck().all()).toContain('catalog_price_key_lookup');
  // Ungültige Kontowährung lehnt die Datenbank ab.
  const user = db.$client.prepare('SELECT id FROM user LIMIT 1').pluck().get() as string;
  expect(() => db.$client.prepare("INSERT INTO account_currency (user_id, currencies) VALUES (?, '[]')").run(user)).toThrow();
});
