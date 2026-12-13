import { resolve } from 'node:path';
import { sql } from 'drizzle-orm';
import { expect, test } from 'vitest';
import { checkClassification } from '../../src/core/userdata/registry';
import { closeDatabase, openDatabase } from '../../src/core/db/client';
import { runMigrations } from '../../src/core/db/migrate';
import { checkIsolation } from '../helpers/isolation';
import { useCleanup, useTmpDir } from '../helpers/tmp';
import { checkUserScopeRules } from './user-scope-rules';
import * as leaky from './fixtures/leaky/src/core/items/repo/items';
import * as ok from './fixtures/ok/src/core/items/repo/items';
import * as okStore from './fixtures/ok/src/core/items/store';
import * as leakyStore from './fixtures/leaky/src/core/items/store';
import * as leakyFields from './fixtures/leaky-fields/src/core/items/repo/items';
import * as leakyFieldsStore from './fixtures/leaky-fields/src/core/items/store';

const tmp = useTmpDir();
const cleanup = useCleanup();

async function migratedTables(extra?: string) {
  const db = await openDatabase(tmp());
  cleanup(() => closeDatabase(db));
  await runMigrations(db, { migrationsDir: resolve('drizzle') });
  if (extra) db.run(sql.raw(extra));
  return db.all<{ name: string }>(sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`).map(row => row.name);
}

test('gate 1: every table of the migrated database is classified exactly once', async () => {
  expect(checkClassification(await migratedTables())).toEqual([]);
});
test('gate 1: an unclassified table is reported', async () => {
  expect(checkClassification(await migratedTables('CREATE TABLE demo (id integer)'))).toEqual(['demo: nicht klassifiziert']);
});
test('gate 1: a registered table that does not exist is reported', async () => {
  const tables = (await migratedTables()).filter(name => name !== 'session');
  expect(checkClassification(tables)).toEqual(['session: registriert, aber nicht in der Datenbank']);
});

test('gate 2: src follows the user scope rules', () => {
  expect(checkUserScopeRules(resolve('.'))).toEqual([]);
});
test('instance layer requires synchronous tx functions and is inaccessible to addons', () => {
  expect(checkUserScopeRules(resolve('tests/gates/fixtures/instance-ok'))).toEqual([]);
  expect(checkUserScopeRules(resolve('tests/gates/fixtures/instance-bad'))).toEqual(expect.arrayContaining([
    'src/core/userdata/instance/collection.ts: leak braucht synchrones tx: Db als ersten Parameter',
    'src/core/addons/host.ts: Instanz-Schicht nur aus dem Kern ohne Addons importierbar',
    'modules/addons/demo/index.ts: Instanz-Schicht nur aus dem Kern ohne Addons importierbar',
    'modules/addons/demo/dynamic.ts: Instanz-Schicht nur aus dem Kern ohne Addons importierbar',
    'src/app/route.ts: Instanz-Schicht nur aus dem Kern ohne Addons importierbar',
    'src/app/alias.ts: Instanz-Schicht nur aus dem Kern ohne Addons importierbar',
  ]));
});
test('gate 2: compliant fixture passes, the three broken ones are reported', () => {
  const fixture = (name: string) => checkUserScopeRules(resolve('tests/gates/fixtures', name));
  expect(fixture('ok')).toEqual([]);
  expect(fixture('no-ctx')).toEqual(['src/core/items/repo/items.ts: listItems braucht ctx: UserContext als ersten Parameter']);
  expect(fixture('client-outside')).toEqual(['src/core/items/service.ts: direktes SQL (.prepare) außerhalb erlaubter Ordner', 'src/core/items/service.ts: direktes SQL ($client) außerhalb erlaubter Ordner']);
  expect(fixture('no-isolation-test')).toEqual(['src/core/items/repo/items.ts: Isolationstest items.isolation.test.ts fehlt']);
});
test('gate 2: drizzle access to user tables outside repo/ is reported', () => {
  expect(checkUserScopeRules(resolve('tests/gates/fixtures/drizzle-outside'))).toEqual([
    'src/core/items/report.ts: Nutzertabellen (account, passkey, session, user, verification) außerhalb von repo/ importiert',
    'src/core/items/service.ts: Nutzertabellen (user) außerhalb von repo/ importiert',
  ]);
});
test('gate 2: an isolation test counts only if it runs the helper on every exported function', () => {
  expect(checkUserScopeRules(resolve('tests/gates/fixtures/fake-isolation-test'))).toEqual([
    'src/core/items/repo/items.ts: items.isolation.test.ts ruft expectIsolation nicht mit dem Repo auf',
  ]);
  expect(checkUserScopeRules(resolve('tests/gates/fixtures/partial-isolation-test'))).toEqual([
    'src/core/items/repo/items.ts: items.isolation.test.ts prüft deleteItem nicht mit expectIsolation',
  ]);
});

const users = [{ userId: 'a', role: 'user' as const }, { userId: 'b', role: 'user' as const }] as const;
test('gate 3: isolation helper accepts a repo that respects ctx', async () => {
  expect(await checkIsolation({
    users: [...users],
    seed: async ctx => [(await ok.addItem(ctx, 'x')).id],
    rowsOf: async userId => okStore.rowsOf(userId),
    read: { listItems: ctx => ok.listItems(ctx) },
    write: { deleteItem: (ctx, foreignId) => ok.deleteItem(ctx, foreignId) },
  })).toEqual([]);
});
test('gate 3: isolation helper reports a repo that ignores ctx', async () => {
  expect(await checkIsolation({
    users: [...users],
    seed: async ctx => [(await leaky.addItem(ctx)).id],
    rowsOf: async userId => leakyStore.rowsOf(userId),
    read: { listItems: ctx => leaky.listItems(ctx) },
    write: { deleteItem: (ctx, foreignId) => leaky.deleteItem(ctx, foreignId) },
  })).toEqual(['listItems: liefert Zeilen von B (b-1)', 'deleteItem: ändert Zeilen von B']);
});
// Codeprüfung 02.11.2026 (medium): eine fehlschlagende Beobachtung und fehlende Fremddaten machen die Probe rot statt still grün.
test('gate 3: isolation helper fails on a broken observation and on empty foreign data', async () => {
  await expect(checkIsolation({
    users: [...users],
    seed: async ctx => [(await leaky.addItem(ctx)).id],
    rowsOf: async () => { throw new Error('Beobachtung kaputt'); },
    write: { deleteItem: (ctx, foreignId) => leaky.deleteItem(ctx, foreignId) },
  })).rejects.toThrow('Beobachtung kaputt');
  expect(await checkIsolation({
    users: [...users],
    seed: async () => [],
    rowsOf: async userId => okStore.rowsOf(userId),
    read: { listItems: ctx => ok.listItems(ctx) },
  })).toEqual(['seed: keine Daten von B (IDs und Zeilen nötig)']);
});
test('gate 3: isolation helper reports leaks without row ids and in-place changes behind references', async () => {
  expect(await checkIsolation({
    users: [...users],
    seed: async ctx => [(await leakyFields.addItem(ctx, 'x')).id],
    rowsOf: async userId => leakyFieldsStore.rowsOf(userId),
    read: { countItems: ctx => leakyFields.countItems(ctx) },
    write: { renameItem: (ctx, foreignId) => leakyFields.renameItem(ctx, foreignId) },
  })).toEqual(['countItems: Ergebnis als A ändert sich durch Daten von B', 'renameItem: ändert Zeilen von B']);
});
