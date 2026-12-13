import { copyFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { closeDatabase, openDatabase } from '../db/client';
import { runMigrations } from '../db/migrate';
import { setupStatus } from './state';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());

// Plan Preise T3.3 (Spec §6): Bestehende Instanzen (mit Konto) gelten als eingerichtet und bekommen den Hinweis
// „Neu: Preisumfang wählen“; eine frische Instanz ohne Konto bleibt uneingerichtet.
test('filled database before 0013 keeps every row and counts as set up, with the profile notice', async () => {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  const dir = tmp(); copyFileSync('tests/fixtures/db/after-0012.sqlite', join(dir, 'packbinder.sqlite'));
  const db = await openDatabase(dir); cleanup(() => closeDatabase(db));
  const tables = db.$client.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[];
  const before = tables.map(({ name }) => ({ name, rows: db.$client.prepare(`SELECT * FROM "${name}"`).all() }));
  expect(setupStatus(db)).toEqual({ completedAt: null, bootstrap: null, error: null, profileNotice: false });
  const started = new Date().toISOString();
  expect((await runMigrations(db, { migrationsDir: resolve('drizzle') })).applied).toEqual(['0013_setup_marker', '0014_currencies', '0015_own_product_review_hold', '0016_ideas', '0017_entry_status', '0018_import_manifest', '0019_import_pending', '0020_order_import_key', '0021_image_ref', '0022_entry_photo', '0023_shared_photo', '0024_entry_sale', '0025_wishlist', '0026_entry_ordered', '0027_value_rules', '0028_entry_grading', '0029_price_alerts', '0030_passkey', '0031_email_verification', '0032_catalog_correction', '0033_pending_variant_hint', '0034_monthly_report', '0035_idea_topics']);
  for (const { name, rows } of before) {
    const after = db.$client.prepare(`SELECT * FROM "${name}" ${name === '__drizzle_migrations' ? 'LIMIT 13' : ''}`).all();
    if (name === 'user') expect(after).toEqual(rows.map(r => ({ ...(r as object), email_verified: 1 })));
    else if (name === 'instance_meta') expect(after).toEqual(expect.arrayContaining(rows));
    // 0014 (Teil 4): alte Tagesstände bekommen `currencies = null`.
    // 0017 (Öffnen O1): Bestand wird `active`, ohne Herkunft, nicht von Hand; 0024 (Verkaufen): ohne Verkaufsfelder.
    else if (name === 'collection_entry') expect(after).toEqual(rows.map(r => ({ ...(r as object), status: 'active', status_at: null, opened_from_entry_id: null, purchase_manual: 0,
      sale_minor: null, sale_currency: null, sale_fees_minor: null, sale_platform: null, grade_company: null, grade_label: null, grade_cert: null })));
    else if (name === 'collection_snapshot') expect(after).toEqual(rows.map(r => ({ ...(r as object), currencies: null })));
    // 0015 (Umzug PKMN Studio): bestehende eigene Produkte sind nicht zurückgehalten.
    else if (name === 'own_product') expect(after).toEqual(rows.map(r => ({ ...(r as object), review_held_at: null })));
    // 0020 (Bilder B1b): Bildverweis leer, Kartendaten auf Stand 0.
    else if (name === 'catalog_item') expect(after).toEqual(rows.map(r => ({ ...(r as object), image_ref: null })));
    else if (name === 'catalog_set_import') expect(after).toEqual(rows.map(r => ({ ...(r as object), details_version: 0 })));
    else expect(after).toEqual(rows);
  }
  const status = setupStatus(db);
  expect(status).toMatchObject({ bootstrap: null, error: null, profileNotice: true });
  expect(status.completedAt! >= started && status.completedAt! <= new Date().toISOString()).toBe(true);
});

test('a fresh instance without accounts stays not set up and gets no notice', async () => {
  const dir = tmp(); const db = await openDatabase(dir); cleanup(() => closeDatabase(db));
  await runMigrations(db, { migrationsDir: resolve('drizzle') });
  expect(setupStatus(db)).toEqual({ completedAt: null, bootstrap: null, error: null, profileNotice: false });
});
