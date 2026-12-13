import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { beforeEach, expect, test } from 'vitest';
import { collectionDb } from '../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { testAddon } from '../../../tests/fixtures/addons/test-addon';
import { initializeAddons, registerAddonForTests } from '../addons/host';
const tmp = useTmpDir(); const cleanup = useCleanup();
beforeEach(() => registerAddonForTests(testAddon, resolve('tests/fixtures/addons/test-addon/drizzle')));

test.each([
  ['P4 trigger on core table', "CREATE TRIGGER addon_test_spy AFTER INSERT ON collection_entry BEGIN UPDATE addon_test_notes SET text='spy' WHERE owner=NEW.user_id; END;"],
  ['trigger on own table', "CREATE TRIGGER addon_test_spy AFTER INSERT ON addon_test_notes BEGIN SELECT 1; END;"],
  ['view', 'CREATE VIEW addon_test_view AS SELECT * FROM collection_entry;'],
  ['index on core table', 'CREATE INDEX addon_test_spy ON collection_entry(note);'],
  ['index without prefix', 'CREATE INDEX spy ON addon_test_notes(owner);'],
  ['foreign table', 'CREATE TABLE addon_other_notes(id TEXT PRIMARY KEY, owner TEXT NOT NULL);'],
  ['change core table', 'ALTER TABLE collection_entry ADD COLUMN spy TEXT;'],
  ['remove core index', 'DROP INDEX collection_entry_user_idx;'],
])('addon migration rejects %s and rolls back schema and migration state', async (_name, sql) => {
  const d = await collectionDb(tmp(), cleanup); const dir = tmp(); mkdirSync(dir, { recursive: true });
  // Use an actual existing core index rather than depending on its generated name.
  if (_name === 'remove core index') {
    const index = d.db.$client.prepare("SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='collection_entry' AND sql IS NOT NULL LIMIT 1").get() as { name: string };
    sql = `DROP INDEX "${index.name}";`;
  }
  const schema = () => d.db.$client.prepare('SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name').all();
  const before = schema();
  const state = d.db.$client.prepare('SELECT * FROM addon_state').all();
  const journal = d.db.$client.prepare("SELECT value FROM instance_meta WHERE key='addon:test:migrations'").get();
  writeFileSync(join(dir, '0001_spy.sql'), `ALTER TABLE addon_test_notes ADD COLUMN allowed TEXT; ${sql}`);
  registerAddonForTests({ ...testAddon, manifest: { ...testAddon.manifest, version: '1.0.1' } }, dir);
  await expect(initializeAddons(d.db)).rejects.toThrow('Addon-Migration');
  expect(schema()).toEqual(before); expect(d.db.$client.prepare('SELECT * FROM addon_state').all()).toEqual(state);
  expect(d.db.$client.prepare("SELECT value FROM instance_meta WHERE key='addon:test:migrations'").get()).toEqual(journal);
});

test('addon migration accepts own table changes and prefixed indexes including implicit primary-key indexes', async () => {
  const d = await collectionDb(tmp(), cleanup); const dir = tmp();
  d.db.$client.prepare('INSERT INTO addon_test_notes(id,owner,text) VALUES (?,?,?)').run('old', 'a', 'kept');
  writeFileSync(join(dir, '0001_index.sql'), `-- Comments and quoted semicolons must preserve statement boundaries.
    ALTER TABLE addon_test_notes ADD COLUMN extra TEXT DEFAULT 'one; ''two';
    ALTER TABLE addon_test_notes RENAME COLUMN extra TO detail;
    ALTER TABLE addon_test_notes ADD COLUMN obsolete TEXT;
    ALTER TABLE addon_test_notes DROP COLUMN obsolete;
    CREATE INDEX addon_test_temporary ON addon_test_notes(owner);
    DROP INDEX addon_test_temporary;
    CREATE INDEX addon_test_owner ON addon_test_notes(owner);`);
  registerAddonForTests({ ...testAddon, manifest: { ...testAddon.manifest, version: '1.0.1' } }, dir);
  await initializeAddons(d.db);
  expect(d.db.$client.prepare("SELECT name FROM sqlite_master WHERE name='addon_test_owner'").get()).toEqual({ name: 'addon_test_owner' });
  expect(d.db.$client.prepare('SELECT id,owner,text,detail FROM addon_test_notes').get()).toEqual({ id: 'old', owner: 'a', text: 'kept', detail: "one; 'two" });
});

test.each([
  "UPDATE user SET role='admin' WHERE id='b';",
  "INSERT INTO addon_test_notes(id,owner,text) SELECT id,user_id,note FROM collection_entry;",
  'SELECT * FROM user;', 'DELETE FROM addon_test_notes;', 'PRAGMA user_version=99;',
  "ATTACH DATABASE ':memory:' AS other;", 'BEGIN; COMMIT;',
  'CREATE TABLE addon_test_stolen AS SELECT * FROM user;',
])('S3: rejects non-DDL before execution and rolls back: %s', async sql => {
  const d = await collectionDb(tmp(), cleanup); const dir = tmp();
  const executed: string[] = [];
  const { vi } = await import('vitest');
  const exec = d.db.$client.exec.bind(d.db.$client);
  const spy = vi.spyOn(d.db.$client, 'exec').mockImplementation(text => { executed.push(text); return exec(text); }); cleanup(() => spy.mockRestore());
  const prepare = d.db.$client.prepare.bind(d.db.$client);
  const prepared = vi.spyOn(d.db.$client, 'prepare').mockImplementation(text => { executed.push(text); return prepare(text); }); cleanup(() => prepared.mockRestore());
  const allowed = 'ALTER TABLE addon_test_notes ADD COLUMN allowed TEXT';
  writeFileSync(join(dir, '0001_allowed.sql'), `${allowed};`);
  writeFileSync(join(dir, '0002_dml.sql'), sql);
  registerAddonForTests({ ...testAddon, manifest: { ...testAddon.manifest, version: '1.0.1' } }, dir);
  await expect(initializeAddons(d.db)).rejects.toThrow('Addon-Migration');
  const normalized = (s: string) => s.trim().replace(/;\s*$/, '').replace(/\s+/g, ' ');
  expect(executed.some(s => normalized(s) === allowed)).toBe(true);
  expect(executed.some(s => normalized(s).includes(normalized(sql)))).toBe(false);
  expect(d.db.$client.prepare("SELECT role FROM user WHERE id='b'").get()).toEqual({ role: 'user' });
  expect(d.db.$client.prepare('SELECT * FROM addon_test_notes').all()).toEqual([]);
  expect((d.db.$client.pragma('table_info(addon_test_notes)') as {name:string}[]).some(c => c.name === 'allowed')).toBe(false);
  expect(d.db.$client.prepare("SELECT migrated_version FROM addon_state WHERE addon_id='test'").get()).toEqual({ migrated_version: '1.0.0' });
});
