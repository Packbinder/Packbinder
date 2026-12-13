import { copyFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { closeDatabase, openDatabase } from './client';
import { runMigrations } from './migrate';
import { tableSnapshot } from '../../../tests/helpers/migration';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());

// Spec Bilder B1b: Bildverweise kommen als Spalte; bestehende Kataloge holen sie mit dem nächsten Lauf. Dafür beginnen alle Sets mit
// `details_version` 0 und gelten dem Loader als unvollständig; alle Zeilen bleiben unverändert.
test('filled database before 0021 keeps every row; image_ref starts empty and every set starts at details version 0', async () => {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  const dir = tmp(); copyFileSync('tests/fixtures/db/after-0020.sqlite', join(dir, 'packbinder.sqlite'));
  const db = await openDatabase(dir); cleanup(() => closeDatabase(db));
  const before = tableSnapshot(db);
  expect(db.$client.prepare('SELECT status FROM catalog_set_import').all()).toEqual([{ status: 'complete' }]);
  expect((await runMigrations(db, { migrationsDir: resolve('drizzle') })).applied).toEqual(['0021_image_ref', '0022_entry_photo', '0023_shared_photo', '0024_entry_sale', '0025_wishlist', '0026_entry_ordered', '0027_value_rules', '0028_entry_grading', '0029_price_alerts', '0030_passkey', '0031_email_verification', '0032_catalog_correction', '0033_pending_variant_hint', '0034_monthly_report', '0035_idea_topics']);
  for (const { name, columns, rows: oldRows } of before)
    for (const rows of [name === 'user' ? oldRows.map(row => ({ ...(row as object), email_verified: 1 })) : oldRows])
    expect(db.$client.prepare(`SELECT ${columns.map(c => `"${c}"`).join(',')} FROM "${name}" ${name === '__drizzle_migrations' ? `LIMIT ${rows.length}` : ''}`).all()).toEqual(rows);
  expect(db.$client.prepare('SELECT details_version FROM catalog_set_import').all()).toEqual([{ details_version: 0 }]);
  expect(db.$client.prepare('SELECT image_ref FROM catalog_item').all()).toEqual([{ image_ref: null }]);
});
