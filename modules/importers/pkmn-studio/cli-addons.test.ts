import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { catalogDb } from '../../../tests/helpers/catalog';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { user } from '../../../src/core/db/schema/auth';
import { catalogGame } from '../../../src/core/db/schema/catalog';
import { collectionEntry } from '../../../src/core/db/schema/collection';

// Befund Gegenlesen #60 (high): In einem frischen Befehlsprozess registriert niemand die Addon-Tabellen; ohne sie übersähe der Befehl
// Addon-Zeilen des Kontos, und `--replace-import` löschte über Fremdschlüssel mit. Der Befehl läuft deshalb in einem eigenen Prozess,
// in dem nur das Test-Addon bekannt ist (wie ein eingebundenes Addon im Image); seine Tabelle legt der Test direkt an.
const child = (dir: string, file: string, args: string[]) => {
  const script = join(dir, 'run.mts'); const root = resolve('.');
  writeFileSync(script, `import { registerAddonForTests } from '${root}/src/core/addons/registry';
import { testAddon } from '${root}/tests/fixtures/addons/test-addon';
import { runImportCli } from '${root}/modules/importers/pkmn-studio/cli';
registerAddonForTests(testAddon, '${root}/tests/fixtures/addons/test-addon/drizzle');
const result = await runImportCli(${JSON.stringify(['--from', file, '--to', 'ziel@example.test', ...args])}, { DATA_DIR: process.env.DATA_DIR, PACKBINDER_TEST_MODULES: '1' }, { idMap: { cards: new Map(), products: new Map() } });
console.log(JSON.stringify(result));`);
  const out = spawnSync(process.execPath, ['--import', 'tsx', script], { cwd: root, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: 'test', DATA_DIR: dir, PACKBINDER_TEST_MODULES: '1' } });
  if (out.status !== 0) throw new Error(out.stderr);
  return JSON.parse(out.stdout.trim().split('\n').at(-1)!) as { code: number; output: Record<string, unknown> };
};
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());
const exportDoc = { kopf: { format: 'pkmn.studio-datenexport/1', abgeschnitten: false }, daten: { portfolios: [{ id: 1, name: 'Erfundener Ordner' }], cards: [],
  products: [{ id: 3, name: 'Erfundene Box', type: 'ETB', purchase_price: 40, purchase_date: '2025-02-02', quantity: 1, catalog_product_id: null, shipping_cost: null, condition: 'sealed', status: 'active', language: 'DE', notes: null, game: 'pokemon', portfolio_id: 1 }] } };

test('addon rows of the account block --replace-import in a fresh command process (dry run and real run), nothing changes', async () => {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  const dir = tmp(); const db = await catalogDb(dir, cleanup); const now = new Date('2026-09-01T12:00:00Z');
  db.insert(user).values({ id: 'u1', email: 'ziel@example.test', name: 'Synthetic', role: 'user', country: 'DE', createdAt: now, updatedAt: now }).run();
  db.insert(catalogGame).values({ id: 'pokemon', kind: 'full', enabled: true, updatedAt: 'now' }).run();
  db.$client.exec('CREATE TABLE addon_test_notes (id TEXT PRIMARY KEY NOT NULL, owner TEXT NOT NULL REFERENCES user(id), text TEXT NOT NULL)');
  const file = join(dir, 'daten.json'); writeFileSync(file, JSON.stringify(exportDoc));
  const run = (...args: string[]) => child(dir, file, args);
  expect(run().output).toMatchObject({ status: 'imported' });
  db.$client.prepare("INSERT INTO addon_test_notes (id, owner, text) VALUES ('note-1', 'u1', 'Synthetic')").run();
  const entries = db.select().from(collectionEntry).all();
  for (const args of [['--replace-import', '--dry-run'], ['--replace-import']])
    expect(run(...args), args.join(' ')).toMatchObject({ code: 1, output: { status: 'changed', target: { blocking: expect.arrayContaining(['addon_test_notes']) },
      replace: { deviations: { missing: 0, added: 0, changed: 0, otherTables: 1 } } } });
  expect(db.$client.prepare('SELECT count(*) n FROM addon_test_notes').get()).toEqual({ n: 1 });
  expect(db.select().from(collectionEntry).all()).toEqual(entries);
});
