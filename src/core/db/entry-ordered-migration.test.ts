import { copyFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { tableSnapshot } from '../../../tests/helpers/migration';
import { closeDatabase, openDatabase } from './client';
import { runMigrations } from './migrate';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());

// Spec Bestellt §2: `ordered` braucht einen neuen CHECK, also werden Posten und „Zu klären“ neu aufgebaut. Jede Zeile bleibt gleich, und
// die Verweise anderer Tabellen auf den Posten gelten weiter.
async function migrated() {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  const dir = tmp(); copyFileSync('tests/fixtures/db/after-0025.sqlite', join(dir, 'packbinder.sqlite'));
  const db = await openDatabase(dir); cleanup(() => closeDatabase(db));
  const before = tableSnapshot(db);
  const applied = (await runMigrations(db, { migrationsDir: resolve('drizzle') })).applied;
  return { db, before, applied };
}

test('filled database before 0026 keeps every row and column order of entries and pending rows', async () => {
  const { db, before, applied } = await migrated();
  expect(applied[0]).toBe('0026_entry_ordered');
  for (const { name, columns, rows: oldRows } of before)
    for (const rows of [name === 'user' ? oldRows.map(row => ({ ...(row as object), email_verified: 1 })) : oldRows])
    expect(db.$client.prepare(`SELECT ${columns.map(c => `"${c}"`).join(',')} FROM "${name}" ${name === '__drizzle_migrations' ? `LIMIT ${rows.length}` : ''}`).all()).toEqual(rows);
  expect(db.$client.pragma('foreign_key_check')).toEqual([]);
});

// Der Neuaufbau von drizzle-kit kennt nur das Schema: Ein von Hand gesetzter Standard (`owned_since`, 0012) ginge sonst still verloren.
test('0026 keeps every column definition and foreign key of the rebuilt tables', async () => {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  const dir = tmp(); copyFileSync('tests/fixtures/db/after-0025.sqlite', join(dir, 'packbinder.sqlite'));
  const db = await openDatabase(dir); cleanup(() => closeDatabase(db));
  const shape = () => ['collection_entry', 'import_pending'].map(table => ({ columns: (db.$client.pragma(`table_info("${table}")`) as { name: string }[]).filter(c => !c.name.startsWith('grade_') && c.name !== 'variant_hint'), keys: (db.$client.pragma(`foreign_key_list("${table}")`) as { from: string; id: number }[]).map(({ id: _id, ...key }) => { void _id; return key; }).sort((x, y) => x.from.localeCompare(y.from)) }));
  const before = shape();
  await runMigrations(db, { migrationsDir: resolve('drizzle') });
  expect(shape()).toEqual(before);
  expect(db.$client.pragma('foreign_key_check')).toEqual([]);
});

test('0026 admits ordered, still rejects unknown status and an ordered entry with an opening origin', async () => {
  const { db } = await migrated();
  const set = (patch: string, id = 'fixture-entry') => () => db.$client.prepare(`UPDATE collection_entry SET ${patch} WHERE id = ?`).run(id);
  expect(set("status = 'ordered', status_at = '2026-11-01'")).not.toThrow();
  expect(set("status = 'lost'")).toThrow(/collection_entry_status/);
  expect(set("opened_from_entry_id = 'fixture-sold'")).toThrow(/collection_entry_ordered/);
  expect(set("sale_minor = 1")).toThrow(/collection_entry_sale/);
  const pending = (status: string) => () => db.$client.prepare('UPDATE import_pending SET status = ? WHERE id = ?').run(status, 'fixture-pending');
  expect(pending('ordered')).not.toThrow();
  expect(pending('lost')).toThrow(/import_pending_status/);
});

test('0026 keeps indexes and references: self reference, pending origin and photo of a rebuilt entry', async () => {
  const { db } = await migrated();
  const indexes = (db.$client.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name IN ('collection_entry', 'import_pending') AND name NOT LIKE 'sqlite_%'").all() as { name: string }[]).map(i => i.name).sort();
  expect(indexes).toEqual(['collection_entry_opened_from', 'collection_entry_owner_item', 'import_pending_owner']);
  const userId = (db.$client.prepare("SELECT user_id FROM collection_entry WHERE id = 'fixture-entry'").get() as { user_id: string }).user_id;
  db.$client.prepare("UPDATE collection_entry SET status = 'opened', status_at = '2026-11-01' WHERE id = 'fixture-entry'").run();
  db.$client.prepare("UPDATE collection_entry SET opened_from_entry_id = 'fixture-entry' WHERE id = 'fixture-entry-prices'").run();
  db.$client.prepare("UPDATE import_pending SET opened_from_entry_id = 'fixture-entry' WHERE id = 'fixture-pending'").run();
  db.$client.prepare("INSERT INTO entry_photo (entry_id, user_id, hash, bytes, created_at) VALUES ('fixture-entry', ?, 'synthetic', 1, '2026-11-01T00:00:00.000Z')").run(userId);
  db.$client.prepare("DELETE FROM collection_entry WHERE id = 'fixture-entry'").run();
  expect(db.$client.prepare("SELECT opened_from_entry_id AS origin FROM collection_entry WHERE id = 'fixture-entry-prices'").get()).toEqual({ origin: null });
  expect(db.$client.prepare("SELECT opened_from_entry_id AS origin FROM import_pending WHERE id = 'fixture-pending'").get()).toEqual({ origin: null });
  expect(db.$client.prepare('SELECT count(*) AS n FROM entry_photo').get()).toEqual({ n: 0 });
  expect(() => db.$client.prepare("UPDATE collection_entry SET opened_from_entry_id = 'gone' WHERE id = 'fixture-sold'").run()).toThrow(/FOREIGN KEY/);
});
