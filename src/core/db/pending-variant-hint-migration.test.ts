import { copyFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, test } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { tableSnapshot } from '../../../tests/helpers/migration';
import { closeDatabase, openDatabase } from './client';
import { runMigrations } from './migrate';
const tmp = useTmpDir(); const cleanup = useCleanup();

// Spec Fremd-Import §2 und Abnahme 6: eine leere Spalte `variant_hint` an „Zu klären“; jede vorhandene Zeile bleibt gleich und ohne Hinweis.
test('0033 adds an empty print hint to the pending list while preserving every existing row', async () => {
  const dir = tmp(); copyFileSync('tests/fixtures/db/after-0032.sqlite', join(dir, 'packbinder.sqlite'));
  const db = await openDatabase(dir); cleanup(() => closeDatabase(db));
  const before = tableSnapshot(db);
  expect(db.$client.prepare('SELECT count(*) AS n FROM import_pending').get()).toEqual({ n: 1 });
  expect((await runMigrations(db, { migrationsDir: resolve('drizzle') })).applied).toEqual(['0033_pending_variant_hint', '0034_monthly_report', '0035_idea_topics']);
  for (const { name, columns, rows } of before)
    expect(db.$client.prepare(`SELECT ${columns.map(c => `"${c}"`).join(',')} FROM "${name}" ${name === '__drizzle_migrations' ? `LIMIT ${rows.length}` : ''}`).all()).toEqual(rows);
  expect(db.$client.prepare('SELECT DISTINCT variant_hint AS h FROM import_pending').all()).toEqual([{ h: null }]);
  db.$client.prepare("UPDATE import_pending SET variant_hint = 'Rainbow Foil'").run();
  expect(db.$client.prepare('SELECT variant_hint AS h FROM import_pending').get()).toEqual({ h: 'Rainbow Foil' });
  expect(db.$client.pragma('foreign_key_check')).toEqual([]);
});
