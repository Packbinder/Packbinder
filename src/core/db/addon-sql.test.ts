import { expect, test } from 'vitest';
import { addonDdl } from './addon-sql';
const tables = new Set(['addon_test_notes', 'addon_test_next']);
test.each([
  'CREATE TABLE addon_test_notes (id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE);',
  "-- header;\n CREATE TABLE IF NOT EXISTS \"addon_test_notes\" (id TEXT, note TEXT DEFAULT 'one; ''two', CHECK(length(note)<100)) STRICT; /* ; */",
  'CREATE UNIQUE INDEX IF NOT EXISTS addon_test_idx ON addon_test_notes(owner);',
  'ALTER TABLE addon_test_notes ADD COLUMN note TEXT DEFAULT \'x\';',
  'ALTER TABLE addon_test_notes RENAME COLUMN note TO text;',
  'ALTER TABLE addon_test_notes RENAME TO addon_test_next;',
  'ALTER TABLE addon_test_notes DROP COLUMN note;',
  'DROP INDEX IF EXISTS addon_test_idx; DROP TABLE IF EXISTS addon_test_next;',
])('strict DDL allows: %s', sql => {
  expect(addonDdl(sql, 'test', tables).length).toBeGreaterThan(0);
});
test.each([
  "UPDATE user SET role='admin';", 'INSERT INTO addon_test_notes SELECT * FROM user;',
  'SELECT 1;', 'DELETE FROM addon_test_notes;', 'PRAGMA foreign_keys=OFF;', "ATTACH ':memory:' AS other;",
  'BEGIN;', 'COMMIT;', 'VACUUM;', 'REINDEX;', 'ANALYZE;',
  'CREATE TABLE addon_test_notes AS SELECT * FROM user;', 'CREATE TEMP TABLE addon_test_notes(id TEXT);',
  'CREATE VIEW addon_test_notes AS SELECT 1;', 'CREATE TRIGGER addon_test_trigger AFTER INSERT ON user BEGIN SELECT 1; END;',
  'CREATE INDEX addon_test_idx ON user(name);', 'CREATE INDEX foreign_idx ON addon_test_notes(owner);',
  'CREATE TABLE main.addon_test_notes(id TEXT);', 'CREATE TABLE addon_test_foreign(id TEXT);',
  'ALTER TABLE addon_test_notes RENAME TO user;', 'ALTER TABLE user ADD COLUMN note TEXT;',
  'DROP TABLE user;', 'DROP INDEX sqlite_autoindex_user_1;',
  'CREATE TABLE addon_test_notes(id TEXT); UPDATE user SET role=\'admin\';',
  'CREATE TABLE addon_test_notes(id TEXT) SELECT 1;', "CREATE TABLE addon_test_notes(id TEXT DEFAULT 'unterminated);",
  '/* unterminated', 'CREATE TABLE addon_test_notes(id TEXT); /* unterminated',
])('strict DDL rejects whole script before execution: %s', sql => {
  expect(() => addonDdl(sql, 'test', tables)).toThrow('Addon-Migration');
});
