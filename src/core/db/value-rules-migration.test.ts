import { copyFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { tableSnapshot } from '../../../tests/helpers/migration';
import { closeDatabase, openDatabase } from './client';
import { runMigrations } from './migrate';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());

// Spec Abschlag §3: Standard aus. Alle Zeilen bleiben, die vorhandene Wahl von Theme und Modus bekommt den Schalter aus; Prozent nur von 0 bis 100.
test('filled database before 0027 keeps every row; the switch starts off and rules start empty', async () => {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  const dir = tmp(); copyFileSync('tests/fixtures/db/after-0026.sqlite', join(dir, 'packbinder.sqlite'));
  const db = await openDatabase(dir); cleanup(() => closeDatabase(db));
  const before = tableSnapshot(db);
  expect((await runMigrations(db, { migrationsDir: resolve('drizzle') })).applied).toEqual(['0027_value_rules', '0028_entry_grading', '0029_price_alerts', '0030_passkey', '0031_email_verification', '0032_catalog_correction', '0033_pending_variant_hint', '0034_monthly_report', '0035_idea_topics']);
  for (const { name, columns, rows: oldRows } of before)
    for (const rows of [name === 'user' ? oldRows.map(row => ({ ...(row as object), email_verified: 1 })) : oldRows])
    expect(db.$client.prepare(`SELECT ${columns.map(c => `"${c}"`).join(',')} FROM "${name}" ${name === '__drizzle_migrations' ? `LIMIT ${rows.length}` : ''}`).all()).toEqual(rows);
  expect(db.$client.prepare('SELECT user_id, mode, value_rules_on FROM user_preference').all()).toEqual([{ user_id: 'fixture-m4', mode: 'dark', value_rules_on: 0 }]);
  expect(db.$client.prepare('SELECT * FROM account_value_rule').all()).toEqual([]);
  const rule = (kind: string, percent: number) => () => db.$client.prepare("INSERT INTO account_value_rule (user_id, kind, key, percent) VALUES ('fixture-m4', ?, 'EX', ?)").run(kind, percent);
  expect(rule('condition', 85)).not.toThrow();
  expect(rule('condition', 85)).toThrow(/UNIQUE/);
  expect(rule('language', 101)).toThrow(/account_value_rule_percent/);
  expect(rule('other', 50)).toThrow(/account_value_rule_kind/);
});
