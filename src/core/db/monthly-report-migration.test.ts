import { copyFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { tableSnapshot } from '../../../tests/helpers/migration';
import { closeDatabase, openDatabase } from './client';
import { runMigrations } from './migrate';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());

// Spec Monatsbericht §2.1 und Abnahme 4: Schalter aus, kein erledigter Monat, Token-Tabelle leer; jede vorhandene Zeile bleibt.
test('0034 starts the monthly report off for every preference and adds an empty token table with unique hashes', async () => {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  const dir = tmp(); copyFileSync('tests/fixtures/db/after-0033.sqlite', join(dir, 'packbinder.sqlite'));
  const db = await openDatabase(dir); cleanup(() => closeDatabase(db));
  const before = tableSnapshot(db);
  expect((await runMigrations(db, { migrationsDir: resolve('drizzle') })).applied).toEqual(['0034_monthly_report', '0035_idea_topics']);
  for (const { name, columns, rows } of before)
    expect(db.$client.prepare(`SELECT ${columns.map(c => `"${c}"`).join(',')} FROM "${name}" ${name === '__drizzle_migrations' ? `LIMIT ${rows.length}` : ''}`).all()).toEqual(rows);
  expect(db.$client.prepare('SELECT user_id, monthly_report_on, monthly_report_last FROM user_preference').all())
    .toEqual([{ user_id: 'fixture-m4', monthly_report_on: 0, monthly_report_last: null }]);
  // Eine neue Zeile ohne Angabe der Spalten bekommt die Standardwerte.
  db.$client.prepare('DELETE FROM user_preference').run();
  db.$client.prepare("INSERT INTO user_preference (user_id) VALUES ('fixture-m4')").run();
  expect(db.$client.prepare('SELECT monthly_report_on, monthly_report_last FROM user_preference').get()).toEqual({ monthly_report_on: 0, monthly_report_last: null });

  expect(db.$client.prepare('SELECT count(*) AS n FROM monthly_report_token').get()).toEqual({ n: 0 });
  const token = (userId: string, hash: string) => () => db.$client.prepare("INSERT INTO monthly_report_token (user_id, token_hash, created_at) VALUES (?, ?, 'now')").run(userId, hash);
  expect(token('fixture-m4', 'a'.repeat(64))).not.toThrow();
  expect(token('fixture-m4', 'b'.repeat(64))).toThrow(/UNIQUE/);
  db.$client.prepare("INSERT INTO user (id, name, email, email_verified, country) VALUES ('other', 'Other', 'other@example.test', 1, 'DE')").run();
  expect(token('other', 'a'.repeat(64))).toThrow(/UNIQUE/);
  expect(token('missing', 'c'.repeat(64))).toThrow(/FOREIGN KEY/);
  expect(db.$client.pragma('foreign_key_check')).toEqual([]);
});
