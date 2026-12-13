import { afterEach, expect, test, vi } from 'vitest';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { eq } from 'drizzle-orm';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { collectionDb } from '../../../tests/helpers/collection';
import { testPackage, testKeys, packageRows, CARD_ID } from '../../../tests/helpers/catalog-package';
import { importPackage } from '../catalog/package-import';
import { openDatabase, closeDatabase } from '../db/client';
import { catalogAlias, catalogItem } from '../db/schema/catalog';
import * as rules from './rules';
import { addEntry, updateEntry, deleteEntry, listEntries, createFolder, renameFolder, deleteFolder, listFolders, collectionTransaction } from './commands';
import { ENTRY_ROWS_MAX, FOLDERS_MAX } from './repo/store';
import { sellEntry } from './sale';
import { collectionEntry } from '../db/schema/collection';

const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.useRealTimers(); });
const setup = () => collectionDb(tmp(), cleanup);

test.each([
  [{ quantity: 0 }, 'INVALID_QUANTITY'], [{ quantity: 10001 }, 'INVALID_QUANTITY'], [{ quantity: 1.5 }, 'INVALID_QUANTITY'],
  [{ purchaseMinor: -1 }, 'INVALID_PRICE'], [{ purchaseMinor: 10000001 }, 'INVALID_PRICE'], [{ purchaseMinor: 1.5 }, 'INVALID_PRICE'],
  [{ purchaseDate: '2026-02-30' }, 'INVALID_DATE'], [{ purchaseDate: '2099-01-01' }, 'INVALID_DATE'],
  [{ note: 'x'.repeat(501) }, 'INVALID_NOTE'], [{ variant: 'other' }, 'INVALID_VARIANT'],
  [{ variant: null }, 'INVALID_VARIANT'], [{ condition: 'sealed' }, 'INVALID_CONDITION'], [{ language: 'xx' }, 'INVALID_LANGUAGE'],
  [{ itemId: 'unknown' }, 'NOT_FOUND'], [{ folderId: 'unknown' }, 'NOT_FOUND'],
])('rejects invalid entry %j as %s', async (patch, code) => {
  const { a, input } = await setup();
  await expect(addEntry(a, { ...input, ...patch })).rejects.toMatchObject({ body: { code } });
});
test('sealed rejects variant and card condition; valid sealed and purchase zero work', async () => {
  const { a } = await setup();
  const input = { itemId: 'sealed-item', quantity: 1, language: 'en', condition: 'sealed' };
  await expect(addEntry(a, { ...input, variant: 'plain' })).rejects.toMatchObject({ body: { code: 'INVALID_VARIANT' } });
  await expect(addEntry(a, { ...input, condition: 'NM' })).rejects.toMatchObject({ body: { code: 'INVALID_CONDITION' } });
  expect(await addEntry(a, { ...input, purchaseMinor: 0 })).toMatchObject({ entry: { purchaseMinor: 0, purchaseCurrency: 'EUR', variant: null } });
});
test('purchase date uses tomorrow in the configured timezone; maximum quantity and price are accepted', async () => {
  const { a, input } = await setup();
  vi.stubEnv('TZ', 'Europe/Berlin'); vi.useFakeTimers(); vi.setSystemTime(new Date('2026-10-21T22:30:00Z'));
  expect(await addEntry(a, { ...input, quantity: 10000, purchaseMinor: 10000000, purchaseDate: '2026-10-23' })).toMatchObject({ entry: { quantity: 10000, purchaseMinor: 10000000 } });
  await expect(addEntry(a, { ...input, purchaseDate: '2026-10-24' })).rejects.toMatchObject({ body: { code: 'INVALID_DATE' } });
});
test('duplicateOf without merge; merge adds quantity and keeps note without counting a new entry', async () => {
  vi.stubEnv('ENTRY_LIMIT_PER_HOUR', '1');
  const { a, input } = await setup();
  const first = await addEntry(a, { ...input, note: 'keep' });
  expect(first).toHaveProperty('entry');
  expect(await addEntry(a, { ...input, note: 'different' })).toMatchObject({ duplicateOf: { quantity: 1 } });
  expect(await addEntry(a, { ...input, quantity: 2, note: 'different' }, { merge: true })).toMatchObject({ entry: { quantity: 3, note: 'keep' }, noteIgnored: true });
  await expect(addEntry(a, { ...input, quantity: 10000 }, { merge: true })).rejects.toMatchObject({ body: { code: 'INVALID_QUANTITY' } });
});
test('rename between validation and BEGIN resolves the alias on the writing connection; entries cascade afterwards', async () => {
  const dir = tmp(); const { a, db, input, item } = await collectionDb(dir, cleanup);
  const second = await openDatabase(dir); cleanup(() => closeDatabase(second));
  const validate = rules.validateEntry;
  vi.spyOn(rules, 'validateEntry').mockImplementationOnce((...args) => {
    const result = validate(...args);
    second.$client.transaction(() => {
      second.update(catalogItem).set({ id: 'P' }).where(eq(catalogItem.id, item.id)).run();
      second.insert(catalogAlias).values({ oldId: item.id, newId: 'P', reason: 'fixture', createdAt: 'now' }).run();
    }).immediate();
    return result;
  });
  expect(await addEntry(a, input)).toMatchObject({ entry: { itemId: 'P' } });
  db.update(catalogItem).set({ id: 'P2' }).where(eq(catalogItem.id, 'P')).run();
  expect(await listEntries(a, {})).toMatchObject([{ itemId: 'P2' }]);
});
test('entry follows an actual package rename by cascade', async () => {
  const { a, db, input } = await setup(); await addEntry(a, input);
  const rows = packageRows();
  rows[0] = { ...rows[0], keys: [{ source: 'demo-source', externalId: 'set', status: 'active' }], fields: { code: { value: 'demo-set', origin: 'demo-source' }, nameEn: { value: 'Synthetic set', origin: 'demo-source' } } };
  rows[1] = { ...rows[1], numberKey: 'TG29', variants: ['plain'], keys: [{ source: 'demo-source', externalId: 'card', status: 'active' }], priceKeys: [],
    fields: { nameEn: { value: 'Synthetic card', origin: 'demo-source' }, number: { value: 'TG29', origin: 'demo-source' }, variants: { value: ['plain'], origin: 'demo-source' } } };
  await importPackage(db, await testPackage(tmp(), { rows }), { games: ['demo-game'], keysDir: testKeys, signal: new AbortController().signal });
  expect(await listEntries(a, {})).toMatchObject([{ itemId: CARD_ID }]);
  expect(await addEntry(a, input)).toMatchObject({ duplicateOf: { itemId: CARD_ID } });
});
test('limit holds with two connections and create-delete-create still counts', async () => {
  vi.stubEnv('ENTRY_LIMIT_PER_HOUR', '3');
  const dir = tmp(); const { a, input } = await collectionDb(dir, cleanup);
  const second = await openDatabase(dir); cleanup(() => closeDatabase(second));
  const outcomes = await Promise.allSettled([0, 1, 2, 3].map((n) => addEntry(n % 2 ? { ...a, db: second } : a, { ...input, purchaseMinor: n })));
  expect(outcomes.filter(r => r.status === 'fulfilled')).toHaveLength(3);
  expect(outcomes.find(r => r.status === 'rejected')).toMatchObject({ reason: { body: { code: 'RATE_LIMITED' } } });
  for (const row of await listEntries(a, {})) await deleteEntry(a, row.id);
  await expect(addEntry(a, input)).rejects.toMatchObject({ body: { code: 'RATE_LIMITED' } });
});
test('independent process and main connection compete at the same hourly limit', async () => {
  vi.stubEnv('ENTRY_LIMIT_PER_HOUR', '3');
  const dir = tmp(); const { a, input } = await collectionDb(dir, cleanup);
  const child = fork(resolve('tests/helpers/collection-writer.ts'), [dir, input.itemId], {
    execArgv: ['--import', 'tsx'], env: { ...process.env, ENTRY_LIMIT_PER_HOUR: '3', PACKBINDER_TEST_MODULES: '1' }, stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
  });
  cleanup(() => child.kill());
  const exited = once(child, 'exit'); await once(child, 'message');
  const remote = once(child, 'message'); child.send('go');
  const local = await Promise.allSettled([0, 1].map(purchaseMinor => addEntry(a, { ...input, purchaseMinor })));
  const [other] = await remote as [string[]]; await exited;
  expect(local.filter(r => r.status === 'fulfilled').length + other.filter(r => r === 'ok').length).toBe(3);
  expect(local.filter(r => r.status === 'rejected').length + other.filter(r => r === 'RATE_LIMITED').length).toBe(1);
  expect(await listEntries(a, {})).toHaveLength(3);
});
test('folders are scoped and case insensitive; deleting folder keeps entries', async () => {
  const { a, b, input } = await setup();
  await expect(createFolder(a, ' ')).rejects.toMatchObject({ body: { code: 'INVALID_NAME' } });
  await expect(createFolder(a, 'x'.repeat(61))).rejects.toMatchObject({ body: { code: 'INVALID_NAME' } });
  const folder = await createFolder(a, ' Cards ');
  await expect(createFolder(a, 'CARDS')).rejects.toMatchObject({ body: { code: 'FOLDER_EXISTS' } });
  await expect(addEntry(b, { ...input, folderId: folder.id })).rejects.toMatchObject({ body: { code: 'NOT_FOUND' } });
  await renameFolder(a, folder.id, 'Keep');
  expect(await listFolders(a)).toMatchObject([{ name: 'Keep' }]); expect(await listFolders(b)).toEqual([]);
  await addEntry(a, { ...input, folderId: folder.id }); await deleteFolder(a, folder.id);
  expect(await listEntries(a, {})).toMatchObject([{ folderId: null }]);
});
test('retired entries stay readable and editable; new ones are rejected', async () => {
  const { a, input, retire } = await setup(); const result = await addEntry(a, input);
  if (!('entry' in result)) throw new Error('entry missing'); retire();
  expect(await listEntries(a, {})).toHaveLength(1);
  expect(await updateEntry(a, result.entry.id, { quantity: 3 })).toMatchObject({ quantity: 3 });
  await expect(addEntry(a, input)).rejects.toMatchObject({ body: { code: 'NOT_FOUND' } });
});

test.each([['TOO_LARGE', 413], ['ACCOUNT_NOT_EMPTY', 409], ['ALREADY_RESTORED', 409], ['PACKAGE_OLDER', 409], ['PACKAGE_IMPORTING', 503], ['DB_BUSY', 503]] as const)('fail maps %s to HTTP %s', (code, statusCode) => {
  try { rules.fail(code); } catch (error) { expect(error).toMatchObject({ statusCode, body: { code } }); return; }
  throw new Error('expected APIError');
});
test('collectionTransaction maps a real exhausted SQLite writer lock to DB_BUSY 503', async () => {
  const dir = tmp(); const { a, db } = await collectionDb(dir, cleanup);
  const second = await openDatabase(dir); cleanup(() => closeDatabase(second));
  db.$client.pragma('busy_timeout = 1'); second.$client.exec('BEGIN IMMEDIATE');
  try {
    expect(() => collectionTransaction(a, () => undefined)).toThrow(expect.objectContaining({ statusCode: 503, body: expect.objectContaining({ code: 'DB_BUSY' }) }));
  } finally { second.$client.exec('ROLLBACK'); }
});

// Security-Check TCG-5, Durchgang 2: Obergrenzen je Konto für Posten-Zeilen (jeder Status) und Ordner.
test('at most ENTRY_ROWS_MAX rows per account, sold ones included; adding and splitting fail with ENTRIES_FULL', async () => {
  const { a, db, input } = await setup();
  const { entry } = await addEntry(a, { ...input, quantity: 2 }) as { entry: { id: string } };
  const columns = (db.$client.prepare('PRAGMA table_info(collection_entry)').all() as { name: string }[]).map(c => c.name).filter(n => n !== 'id' && n !== 'status');
  db.$client.prepare(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?) INSERT INTO collection_entry (id, status, ${columns.join(', ')})
    SELECT 'filler-' || i, 'sold', ${columns.join(', ')} FROM n, collection_entry WHERE collection_entry.id = ?`).run(ENTRY_ROWS_MAX - 2, entry.id);
  expect(await addEntry(a, input, { ordered: true })).toHaveProperty('entry');
  await expect(addEntry(a, input, { ordered: true })).rejects.toMatchObject({ body: { code: 'ENTRIES_FULL' } });
  await expect(sellEntry(a, entry.id, 1, { date: '2026-11-01', priceMinor: null, currency: 'EUR' })).rejects.toMatchObject({ body: { code: 'ENTRIES_FULL' } });
  expect(db.select().from(collectionEntry).where(eq(collectionEntry.id, entry.id)).get()).toMatchObject({ quantity: 2, status: 'active' });
  db.$client.prepare("DELETE FROM collection_entry WHERE id = 'filler-1'").run();
  expect(await sellEntry(a, entry.id, 1, { date: '2026-11-01', priceMinor: null, currency: 'EUR' })).toMatchObject({ quantity: 1, status: 'sold' });
});
test('at most FOLDERS_MAX folders per account', async () => {
  const { a, db } = await setup();
  const insert = db.$client.prepare("INSERT INTO collection_folder (id, user_id, name, name_key, created_at) VALUES (?, ?, ?, ?, 'now')");
  db.$client.transaction(() => { for (let n = 0; n < FOLDERS_MAX - 1; n++) insert.run(`f${n}`, a.userId, `F${n}`, `f${n}`); })();
  expect(await createFolder(a, 'letzter')).toMatchObject({ name: 'letzter' });
  await expect(createFolder(a, 'zu viel')).rejects.toMatchObject({ body: { code: 'FOLDERS_FULL' } });
});
