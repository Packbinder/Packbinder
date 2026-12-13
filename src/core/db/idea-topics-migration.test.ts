import { copyFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, test } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { tableSnapshot } from '../../../tests/helpers/migration';
import { closeDatabase, openDatabase } from './client';
import { runMigrations } from './migrate';
const tmp = useTmpDir(); const cleanup = useCleanup();
test('0035 preserves filled instance and user rows and defaults idea topics to an empty array', async () => {
  const dir = tmp(); copyFileSync('tests/fixtures/db/after-0034.sqlite', join(dir, 'packbinder.sqlite'));
  const db = await openDatabase(dir); cleanup(() => closeDatabase(db));
  const before = tableSnapshot(db);
  expect((await runMigrations(db, { migrationsDir: resolve('drizzle') })).applied).toEqual(['0035_idea_topics']);
  for (const { name, columns, rows } of before)
    expect(db.$client.prepare(`SELECT ${columns.map(c => `"${c}"`).join(',')} FROM "${name}" ${name === '__drizzle_migrations' ? `LIMIT ${rows.length}` : ''}`).all()).toEqual(rows);
  expect(db.$client.prepare('SELECT topics FROM idea').all()).toEqual([{ topics: '[]' }]);
});
