import { copyFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { tableSnapshot } from '../../../tests/helpers/migration';
import { closeDatabase, openDatabase } from './client';
import { runMigrations } from './migrate';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());

// Spec Grading §1: drei leere Spalten an Posten und „Zu klären“; der neue `CHECK` baut die Posten neu auf. Jede Zeile bleibt gleich und roh.
async function filled() {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  const dir = tmp(); copyFileSync('tests/fixtures/db/after-0027.sqlite', join(dir, 'packbinder.sqlite'));
  const db = await openDatabase(dir); cleanup(() => closeDatabase(db));
  return db;
}
const migrate = async (db: Awaited<ReturnType<typeof filled>>) => (await runMigrations(db, { migrationsDir: resolve('drizzle') })).applied;

test('filled database before 0028 keeps every row and all entries stay raw', async () => {
  const db = await filled();
  const before = tableSnapshot(db);
  expect((await migrate(db))[0]).toBe('0028_entry_grading');
  for (const { name, columns, rows: oldRows } of before)
    for (const rows of [name === 'user' ? oldRows.map(row => ({ ...(row as object), email_verified: 1 })) : oldRows])
    expect(db.$client.prepare(`SELECT ${columns.map(c => `"${c}"`).join(',')} FROM "${name}" ${name === '__drizzle_migrations' ? `LIMIT ${rows.length}` : ''}`).all()).toEqual(rows);
  expect(db.$client.prepare('SELECT DISTINCT grade_company AS c, grade_label AS l, grade_cert AS z FROM collection_entry').all()).toEqual([{ c: null, l: null, z: null }]);
  expect(db.$client.prepare('SELECT DISTINCT grade_company AS c, grade_label AS l, grade_cert AS z FROM import_pending').all()).toEqual([{ c: null, l: null, z: null }]);
  expect(db.$client.pragma('foreign_key_check')).toEqual([]);
});

// Die Vorlage hat keine Öffnung und keinen Verkauf mit Feldern. Hier stehen die Zeilen vor dem Migrieren, damit der Neuaufbau keine Spalte
// verlieren kann: Herkunft, Preis von Hand, Status, Verkaufsfelder, Besitzbeginn, Foto und die Herkunft in „Zu klären“.
test('0028 keeps opening origin, manual price, sale fields, photo and every CHECK of entries that only exist before it', async () => {
  const db = await filled(); const c = db.$client;
  const columns = (c.pragma('table_info("collection_entry")') as { name: string }[]).map(x => x.name);
  const clone = (id: string, over: Record<string, unknown>) => {
    const row: Record<string, unknown> = { ...(c.prepare("SELECT * FROM collection_entry WHERE id = 'fixture-entry'").get() as Record<string, unknown>), id, ...over };
    c.prepare(`INSERT INTO collection_entry (${columns.map(x => `"${x}"`).join(',')}) VALUES (${columns.map(() => '?').join(',')})`).run(columns.map(x => row[x] as never));
  };
  clone('x-opened', { status: 'opened', status_at: '2026-10-02', owned_since: '2026-01-01T00:00:00.000Z' });
  clone('x-child', { opened_from_entry_id: 'x-opened', purchase_manual: 1, purchase_minor: 50, owned_since: '2026-02-01T00:00:00.000Z' });
  clone('x-ordered', { status: 'ordered', status_at: '2026-10-03', owned_since: '2026-03-01T00:00:00.000Z' });
  clone('x-sold', { status: 'sold', status_at: '2026-10-04', sale_minor: 1234, sale_currency: 'USD', sale_fees_minor: 56, sale_platform: 'Synthetic', owned_since: '2026-04-01T00:00:00.000Z' });
  const userId = (c.prepare("SELECT user_id FROM collection_entry WHERE id = 'fixture-entry'").get() as { user_id: string }).user_id;
  c.prepare("INSERT INTO entry_photo (entry_id, user_id, hash, bytes, created_at) VALUES ('x-child', ?, 'synthetic', 1, '2026-11-01T00:00:00.000Z')").run(userId);
  c.prepare("UPDATE import_pending SET opened_from_entry_id = 'x-opened'").run();
  const tables = (c.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> '__drizzle_migrations'").all() as { name: string }[]).map(t => t.name);
  // Nur die Spalten von vor der Migration: spätere Migrationen ergänzen welche.
  const known = new Map(tables.map(table => [table, (c.pragma(`table_info("${table}")`) as { name: string }[]).map(x => x.name)]));
  const dump = () => Object.fromEntries(tables.map(table => {
    const kept = known.get(table)!;
    return [table, c.prepare(`SELECT ${kept.map(x => `"${x}"`).join(',')} FROM "${table}" ORDER BY ${kept.map(x => `"${x}"`).join(',')}`).all()];
  }));
  const checks = () => new Map([...(c.prepare("SELECT sql FROM sqlite_master WHERE name = 'collection_entry'").get() as { sql: string }).sql.matchAll(/CONSTRAINT "([^"]+)" CHECK\((.*)\),?\s*$/gm)].map(m => [m[1], m[2]]));
  const before = dump(); const checksBefore = checks();
  expect(checksBefore.size).toBeGreaterThan(5);
  expect((await migrate(db))[0]).toBe('0028_entry_grading');
  before.user = (before.user as object[]).map(row => ({ ...row, email_verified: 1 }));
  expect(dump()).toEqual(before);
  const after = checks();
  for (const [name, rule] of checksBefore) expect(after.get(name)).toBe(rule);
  expect([...after.keys()].filter(name => !checksBefore.has(name))).toEqual(['collection_entry_grade']);
  expect(c.pragma('foreign_key_check')).toEqual([]);
  expect(c.prepare('SELECT opened_from_entry_id AS origin FROM import_pending').get()).toEqual({ origin: 'x-opened' });
  expect(c.prepare("SELECT count(*) AS n FROM entry_photo WHERE entry_id = 'x-child'").get()).toEqual({ n: 1 });
  expect(c.prepare("SELECT count(*) AS n FROM sqlite_master WHERE sql LIKE '%__new_collection_entry%'").get()).toEqual({ n: 0 });
});

// drizzle-kit kennt `owned_since` nur mit `$defaultFn`: Sein Neuaufbau ließe den von Hand gesetzten Standard weg (siehe 0026).
test('0028 keeps every old column definition and foreign key of the rebuilt tables', async () => {
  const db = await filled();
  const shape = () => ['collection_entry', 'import_pending'].map(table => ({
    columns: (db.$client.pragma(`table_info("${table}")`) as { name: string }[]).filter(c => !c.name.startsWith('grade_') && c.name !== 'variant_hint'),
    keys: (db.$client.pragma(`foreign_key_list("${table}")`) as { from: string; id: number }[]).map(({ id: _id, ...key }) => { void _id; return key; }).sort((x, y) => x.from.localeCompare(y.from)),
  }));
  const before = shape();
  await migrate(db);
  expect(shape()).toEqual(before);
  const added = (db.$client.pragma('table_info("collection_entry")') as { name: string; notnull: number; dflt_value: unknown }[]).filter(c => c.name.startsWith('grade_'));
  expect(added.map(c => [c.name, c.notnull, c.dflt_value])).toEqual([['grade_company', 0, null], ['grade_label', 0, null], ['grade_cert', 0, null]]);
});

test('0028 only admits company and label together and a certificate only with a company', async () => {
  const db = await filled(); await migrate(db);
  const set = (patch: string) => () => db.$client.prepare(`UPDATE collection_entry SET ${patch} WHERE id = 'fixture-entry-prices'`).run();
  expect(set("grade_company = 'PSA'")).toThrow(/collection_entry_grade/);
  expect(set("grade_label = '10'")).toThrow(/collection_entry_grade/);
  expect(set("grade_cert = '123'")).toThrow(/collection_entry_grade/);
  expect(set("grade_company = 'PSA', grade_label = '10'")).not.toThrow();
  expect(set("grade_cert = '123'")).not.toThrow();
  expect(set("grade_company = NULL, grade_label = NULL")).toThrow(/collection_entry_grade/);
  expect(set("grade_company = NULL, grade_label = NULL, grade_cert = NULL")).not.toThrow();
});

test('0028 keeps indexes and references: self reference, pending origin and photo of a rebuilt entry', async () => {
  const db = await filled(); await migrate(db);
  const indexes = (db.$client.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'collection_entry' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[]).map(i => i.name).sort();
  expect(indexes).toEqual(['collection_entry_opened_from', 'collection_entry_owner_item']);
  const userId = (db.$client.prepare("SELECT user_id FROM collection_entry WHERE id = 'fixture-entry'").get() as { user_id: string }).user_id;
  db.$client.prepare("UPDATE collection_entry SET status = 'opened', status_at = '2026-11-01' WHERE id = 'fixture-entry'").run();
  db.$client.prepare("UPDATE collection_entry SET opened_from_entry_id = 'fixture-entry' WHERE id = 'fixture-entry-prices'").run();
  db.$client.prepare("UPDATE import_pending SET opened_from_entry_id = 'fixture-entry' WHERE id = 'fixture-pending'").run();
  db.$client.prepare("INSERT INTO entry_photo (entry_id, user_id, hash, bytes, created_at) VALUES ('fixture-entry', ?, 'synthetic', 1, '2026-11-01T00:00:00.000Z')").run(userId);
  db.$client.prepare("DELETE FROM collection_entry WHERE id = 'fixture-entry'").run();
  expect(db.$client.prepare("SELECT opened_from_entry_id AS origin FROM collection_entry WHERE id = 'fixture-entry-prices'").get()).toEqual({ origin: null });
  expect(db.$client.prepare("SELECT opened_from_entry_id AS origin FROM import_pending WHERE id = 'fixture-pending'").get()).toEqual({ origin: null });
  expect(db.$client.prepare('SELECT count(*) AS n FROM entry_photo').get()).toEqual({ n: 0 });
});
