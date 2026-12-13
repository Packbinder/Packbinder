import { eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { collectionDb } from '../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import type { Db } from '../db/client';
import { catalogGame } from '../db/schema/catalog';
import { collectionEntry, importPending, orderImportKey, ownProduct } from '../db/schema/collection';
import { addEntry } from '../collection/commands';
import { assignPending, discardPending } from '../collection/pending';
import { exportCollection } from './export';
import { importPlan } from './import';
import { importPendingOrders, parsePendingFile, PendingFileError, type PendingFileLine } from './pending-import';
import { restoreCollection } from './restore';

// Spec Bestellungen §2–§4: Bestellzeilen aus einer Datei in die Liste „Zu klären“ eines Kontos. Alle Shops, Bestellungen, Namen und
// Preise sind erfunden.
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());
/** Erfundene Kennung einer Position (das Auslesen berechnet echte als SHA-256). */
const orderKey = (n: number) => `synthetic-order-${n}`;
const line = (over: Partial<PendingFileLine> = {}): PendingFileLine => ({ key: orderKey(1), kind: 'card', gameId: 'demo-game', name: 'Erfundene Karte',
  setName: 'Erfundenes Set', number: '7', language: 'de', variant: null, condition: null, category: null, quantity: 2, purchaseMinor: 349, purchaseCurrency: 'EUR',
  purchaseDate: '2026-03-10', shop: 'Erfundener Shop', orderNumber: 'A-1001', position: 1, sourceKey: null, note: 'Variante unbekannt', ...over });
const file = (lines: unknown[]) => ({ format: 'packbinder-pending-orders', version: 1, lines });
const rowsOf = (db: Db, userId: string) => db.select().from(importPending).where(eq(importPending.userId, userId)).all();
const keysOf = (db: Db, userId: string) => db.select().from(orderImportKey).where(eq(orderImportKey.userId, userId)).all().map(k => k.key);
const all = (db: Db) => ['collection_entry', 'import_pending', 'order_import_key', 'own_product'].map(t => db.$client.prepare(`SELECT * FROM "${t}" ORDER BY rowid`).all());
const run = (ctx: Parameters<typeof importPendingOrders>[0], lines: unknown[], dryRun = false) => importPendingOrders(ctx, parsePendingFile(file(lines)), { dryRun });

test('lines land in the target account with reason, data and order note; another account sees nothing', async () => {
  const d = await collectionDb(tmp(), cleanup);
  const result = await run(d.c, [line(), line({ key: orderKey(2), position: 2, orderNumber: null, kind: 'sealed', name: 'Erfundene Box', setName: null, number: null,
    category: 'booster', purchaseMinor: null, purchaseCurrency: 'USD', note: '' })]);
  expect(result).toEqual({ status: 'imported', counts: { new: 2, likelyDuplicate: 0, skippedKey: 0, matchedByKey: 0 } });
  expect(rowsOf(d.db, 'c').map(r => [r.reason, r.kind, r.gameId, r.name, r.setName, r.number, r.language, r.variant, r.condition, r.category, r.quantity,
    r.purchaseMinor, r.purchaseCurrency, r.purchaseDate, r.note, r.status, r.itemId, r.folderId])).toEqual([
    ['order', 'card', 'demo-game', 'Erfundene Karte', 'Erfundenes Set', '7', 'de', null, null, null, 2, 349, 'EUR', '2026-03-10',
      'Bestellung Erfundener Shop A-1001 #1; Variante unbekannt', 'active', null, null],
    ['order', 'sealed', 'demo-game', 'Erfundene Box', null, null, 'de', null, null, 'booster', 2, null, 'USD', '2026-03-10', 'Bestellung Erfundener Shop #2', 'active', null, null]]);
  expect(keysOf(d.db, 'c').sort()).toEqual(['synthetic-order-1', 'synthetic-order-2']);
  for (const other of ['a', 'b']) { expect(rowsOf(d.db, other)).toEqual([]); expect(keysOf(d.db, other)).toEqual([]); }
});

test('a unique source key fills item_id, the line still waits for confirmation; unknown or ambiguous keys stay empty', async () => {
  const d = await collectionDb(tmp(), cleanup);
  const result = await run(d.c, [line({ sourceKey: { source: 'cardmarket', externalId: '100' } }),
    line({ key: orderKey(2), position: 2, sourceKey: { source: 'cardmarket', externalId: '999999' } }),
    line({ key: orderKey(3), position: 3, kind: 'sealed', sourceKey: { source: 'cardmarket', externalId: '100' } })]);
  expect(result.counts).toEqual({ new: 3, likelyDuplicate: 0, skippedKey: 0, matchedByKey: 1 });
  expect(rowsOf(d.db, 'c').map(r => [r.reason, r.itemId])).toEqual([['order', d.item.id], ['order', null], ['order', null]]);
  expect(d.db.select().from(collectionEntry).where(eq(collectionEntry.userId, 'c')).all()).toEqual([]);
});

test('likely duplicate (a): same object within 7 days (active, opened or sold), same normalized name without object; not at 8 days', async () => {
  const d = await collectionDb(tmp(), cleanup);
  await addEntry(d.c, { ...d.input, purchaseMinor: 349, purchaseCurrency: 'EUR', purchaseDate: '2026-03-03' });
  d.db.insert(ownProduct).values({ id: 'u_box', userId: 'c', gameId: 'demo-game', kind: 'sealed', name: 'Erfundene  BÖX', category: 'booster', languages: ['de'], variants: [], createdAt: 'now' }).run();
  expect('entry' in await addEntry(d.c, { ownProductId: 'u_box', quantity: 1, language: 'de', condition: 'sealed', purchaseDate: '2026-03-15' })).toBe(true);
  const sold = d.db.select().from(collectionEntry).where(eq(collectionEntry.userId, 'c')).all().find(e => e.itemId === d.item.id)!;
  d.db.update(collectionEntry).set({ status: 'sold', statusAt: '2026-04-01' }).where(eq(collectionEntry.id, sold.id)).run();
  const key = { source: 'cardmarket', externalId: '100' };
  const result = await run(d.c, [
    line({ sourceKey: key }),
    // 8 Tage und 2 Minor daneben: weder (a) noch (b).
    line({ key: 'k-2', position: 2, sourceKey: key, purchaseDate: '2026-03-11', purchaseMinor: 351 }),
    line({ key: 'k-3', position: 3, kind: 'sealed', name: 'erfundene box', setName: null, number: null, purchaseDate: '2026-03-08' }),
    line({ key: 'k-4', position: 4, kind: 'sealed', name: 'Erfundene Box', setName: null, number: null, purchaseDate: '2026-03-07' }),
    line({ key: 'k-5', position: 5, name: 'Demo Card', purchaseDate: '2026-03-04' }),
  ]);
  expect(result.counts).toEqual({ new: 5, likelyDuplicate: 3, skippedKey: 0, matchedByKey: 2 });
  expect(rowsOf(d.db, 'c').map(r => [r.reason, r.note])).toEqual([
    ['order-likely-duplicate', 'Bestellung Erfundener Shop A-1001 #1; Variante unbekannt; Schon im Bestand: 1× am 03.03.2026 zu 3,49 € (verkauft)'],
    ['order', 'Bestellung Erfundener Shop A-1001 #2; Variante unbekannt; Schon im Bestand: 1× am 03.03.2026 zu 3,49 € (verkauft)'],
    ['order-likely-duplicate', 'Bestellung Erfundener Shop A-1001 #3; Variante unbekannt; Schon im Bestand: 1× am 15.03.2026 ohne Preis'],
    ['order', 'Bestellung Erfundener Shop A-1001 #4; Variante unbekannt; Schon im Bestand: 1× am 15.03.2026 ohne Preis'],
    // Ohne Objekt zählt der Name, auch der eines Katalog-Objekts im Bestand.
    ['order-likely-duplicate', 'Bestellung Erfundener Shop A-1001 #5; Variante unbekannt; Schon im Bestand: 1× am 03.03.2026 zu 3,49 € (verkauft)'],
  ]);
  // Fremde Posten zählen nie, auch nicht mit gleichem Datum und Preis.
  await addEntry(d.b, { ...d.input, purchaseMinor: 999, purchaseCurrency: 'EUR', purchaseDate: '2026-03-20' });
  expect((await run(d.c, [line({ key: 'k-6', position: 6, sourceKey: key, purchaseDate: '2026-03-20', purchaseMinor: 999 })])).counts.likelyDuplicate).toBe(0);
  expect(rowsOf(d.db, 'c').at(-1)!.note).toBe('Bestellung Erfundener Shop A-1001 #6; Variante unbekannt; Schon im Bestand: 1× am 03.03.2026 zu 3,49 € (verkauft)');
});

test('likely duplicate (b): same unit price in the same currency (±1 minor) at any date; the note lists at most three entries', async () => {
  const d = await collectionDb(tmp(), cleanup);
  await addEntry(d.c, { ...d.input, quantity: 2, purchaseMinor: 8990, purchaseCurrency: 'EUR', purchaseDate: '2026-03-12' });
  await addEntry(d.c, { ...d.input, purchaseMinor: 9990, purchaseCurrency: 'EUR' });
  const key = { source: 'cardmarket', externalId: '100' };
  const order = (n: number, over: Partial<PendingFileLine>) => line({ key: `k-${n}`, position: n, sourceKey: key, purchaseDate: '2026-04-11', note: '', ...over });
  const result = await run(d.c, [
    order(1, { purchaseMinor: 8990 }), order(2, { purchaseMinor: 8991 }), order(3, { purchaseMinor: 8800 }),
    order(4, { purchaseMinor: 8990, purchaseCurrency: 'USD' }), order(5, { purchaseMinor: 9990 }), order(6, { purchaseMinor: null }),
  ]);
  expect(result.counts).toEqual({ new: 6, likelyDuplicate: 3, skippedKey: 0, matchedByKey: 6 });
  const both = '2× am 12.03.2026 zu 89,90 €; 1× ohne Datum zu 99,90 €';
  expect(rowsOf(d.db, 'c').map(r => [r.reason, r.note])).toEqual([
    ['order-likely-duplicate', `Bestellung Erfundener Shop A-1001 #1; Schon im Bestand: ${both}`],
    ['order-likely-duplicate', `Bestellung Erfundener Shop A-1001 #2; Schon im Bestand: ${both}`],
    // 30 Tage daneben, anderer Preis: bleibt `order`, die Notiz nennt die vorhandenen Posten.
    ['order', `Bestellung Erfundener Shop A-1001 #3; Schon im Bestand: ${both}`],
    // Gleicher Betrag in anderer Währung ist kein gleicher Preis.
    ['order', `Bestellung Erfundener Shop A-1001 #4; Schon im Bestand: ${both}`],
    // Ein Posten ohne Datum zählt über den Preis und steht als Treffer zuerst.
    ['order-likely-duplicate', 'Bestellung Erfundener Shop A-1001 #5; Schon im Bestand: 1× ohne Datum zu 99,90 €; 2× am 12.03.2026 zu 89,90 €'],
    ['order', `Bestellung Erfundener Shop A-1001 #6; Schon im Bestand: ${both}`],
  ]);
  await addEntry(d.c, { ...d.input, purchaseMinor: 12_345_00, purchaseCurrency: 'USD', purchaseDate: '2026-04-01' });
  await addEntry(d.c, { ...d.input, purchaseDate: '2026-04-10' });
  await run(d.c, [order(7, { purchaseMinor: 1 })]);
  // Vier Posten, drei in der Notiz: der Treffer (1 Tag daneben) zuerst, dann nach Abstand; der ohne Datum fällt weg.
  expect([rowsOf(d.db, 'c').at(-1)!.reason, rowsOf(d.db, 'c').at(-1)!.note]).toEqual(['order-likely-duplicate',
    'Bestellung Erfundener Shop A-1001 #7; Schon im Bestand: 1× am 10.04.2026 ohne Preis; 1× am 01.04.2026 zu 12.345,00 $; 2× am 12.03.2026 zu 89,90 €']);
});

test('a second run of the same file adds nothing, also after discarding and assigning lines', async () => {
  const d = await collectionDb(tmp(), cleanup);
  const lines = [line(), line({ key: orderKey(2), position: 2 }), line({ key: orderKey(3), position: 3 })];
  expect((await run(d.c, lines)).counts.new).toBe(3);
  const [first, second] = rowsOf(d.db, 'c');
  await discardPending(d.c, first.id);
  await assignPending(d.c, second.id, { itemId: d.item.id, variant: 'plain', condition: 'NM' });
  const before = all(d.db);
  expect(await run(d.c, lines, true)).toEqual({ status: 'dry-run', counts: { new: 0, likelyDuplicate: 0, skippedKey: 3, matchedByKey: 0 } });
  expect(await run(d.c, lines)).toEqual({ status: 'imported', counts: { new: 0, likelyDuplicate: 0, skippedKey: 3, matchedByKey: 0 } });
  expect(all(d.db)).toEqual(before);
  // Eine neue Zeile derselben Bestellung kommt dazu, die bekannten nicht.
  expect((await run(d.c, [...lines, line({ key: orderKey(4), position: 4 })])).counts).toEqual({ new: 1, likelyDuplicate: 0, skippedKey: 3, matchedByKey: 0 });
});

test('dry run reports the same counts and changes nothing', async () => {
  const d = await collectionDb(tmp(), cleanup);
  const before = all(d.db);
  expect(await run(d.c, [line({ sourceKey: { source: 'cardmarket', externalId: '100' } }), line({ key: 'k-2', position: 2 })], true))
    .toEqual({ status: 'dry-run', counts: { new: 2, likelyDuplicate: 0, skippedKey: 0, matchedByKey: 1 } });
  expect(all(d.db)).toEqual(before);
});

test('assigning an order line creates an entry with price and date of the order', async () => {
  const d = await collectionDb(tmp(), cleanup);
  await run(d.c, [line({ sourceKey: { source: 'cardmarket', externalId: '100' }, purchaseCurrency: 'USD' })]);
  const [row] = rowsOf(d.db, 'c');
  const result = await assignPending(d.c, row.id, { variant: 'plain', condition: 'NM', language: 'en' });
  expect([result.entry!.itemId, result.entry!.quantity, result.entry!.purchaseMinor, result.entry!.purchaseCurrency, result.entry!.purchaseDate, result.entry!.note])
    .toEqual([d.item.id, 2, 349, 'USD', '2026-03-10', 'Bestellung Erfundener Shop A-1001 #1; Variante unbekannt']);
  expect(rowsOf(d.db, 'c')).toEqual([]);
});

test('an invalid line aborts the whole run without change and names only line and field', async () => {
  const d = await collectionDb(tmp(), cleanup);
  await run(d.c, [line()]);
  const before = all(d.db);
  const invalid = (lines: unknown[]) => { try { parsePendingFile(file(lines)); } catch (error) { return error instanceof PendingFileError ? { code: error.code, line: error.line, field: error.field } : error; } return null; };
  expect(invalid([line({ key: 'k-2' }), line({ key: 'k-3', quantity: 1000 })])).toEqual({ code: 'INVALID_FILE', line: 2, field: 'quantity' });
  expect(invalid([line({ quantity: 0 })])).toMatchObject({ line: 1, field: 'quantity' });
  expect(invalid([line({ purchaseMinor: 10_000_001 })])).toMatchObject({ field: 'purchaseMinor' });
  expect(invalid([line({ purchaseCurrency: 'GBP' })])).toMatchObject({ field: 'purchaseCurrency' });
  expect(invalid([line({ purchaseDate: '2026-02-30' })])).toMatchObject({ field: 'purchaseDate' });
  expect(invalid([line({ name: 'x'.repeat(201) })])).toMatchObject({ field: 'name' });
  expect(invalid([line({ key: 'with space' })])).toMatchObject({ field: 'key' });
  expect(invalid([line(), line({ position: 2 })])).toEqual({ code: 'DUPLICATE_KEY', line: 2, field: 'key' });
  expect(invalid([{ ...line(), extra: 1 }])).toMatchObject({ code: 'INVALID_FILE', line: 1 });
  expect(invalid(Array.from({ length: 5001 }, (_, i) => line({ key: `k-${i}`, position: i + 1 })))).toEqual({ code: 'TOO_MANY_LINES', line: null, field: 'lines' });
  expect(invalid([])).toMatchObject({ code: 'INVALID_FILE', field: 'lines' });
  // Prüfungen gegen die Instanz brechen in der Transaktion ab: Spiel aus, unbekanntes Spiel, Quelle des Spiels unbekannt, Datum in der Zukunft.
  d.db.insert(catalogGame).values({ id: 'other-game', kind: 'full', enabled: false, updatedAt: 'now' }).run();
  const failing = async (lines: unknown[]) => run(d.c, lines).then(() => null, (error: unknown) => error instanceof PendingFileError ? { code: error.code, line: error.line, field: error.field } : error);
  expect(await failing([line({ key: 'k-2' }), line({ key: 'k-3', position: 2, gameId: 'unknown-game' })])).toEqual({ code: 'UNKNOWN_GAME', line: 2, field: 'gameId' });
  d.db.update(catalogGame).set({ enabled: false }).where(eq(catalogGame.id, 'demo-game')).run();
  expect(await failing([line({ key: 'k-2' })])).toMatchObject({ code: 'UNKNOWN_GAME', line: 1 });
  d.db.update(catalogGame).set({ enabled: true }).where(eq(catalogGame.id, 'demo-game')).run();
  expect(await failing([line({ key: 'k-2' }), line({ key: 'k-3', position: 2, sourceKey: { source: 'no-such-source', externalId: '1' } })])).toEqual({ code: 'UNKNOWN_SOURCE', line: 2, field: 'sourceKey' });
  // Geerbte Eigenschaften sind keine Quellen (`toString`, `constructor`, `__proto__`).
  for (const source of ['toString', 'constructor', '__proto__']) expect(await failing([line({ key: 'k-2' }), line({ key: 'k-3', position: 2, sourceKey: { source, externalId: '1' } })])).toEqual({ code: 'UNKNOWN_SOURCE', line: 2, field: 'sourceKey' });
  expect(await failing([line({ key: 'k-2', purchaseDate: '2999-01-01' })])).toMatchObject({ code: 'INVALID_DATE', line: 1, field: 'purchaseDate' });
  expect(all(d.db)).toEqual(before);
});

test('export and restore keep both new reasons and the order keys; a later import skips them in the new account', async () => {
  const d = await collectionDb(tmp(), cleanup);
  await addEntry(d.a, { ...d.input, purchaseDate: '2026-03-10' });
  await run(d.a, [line({ sourceKey: { source: 'cardmarket', externalId: '100' } }), line({ key: orderKey(2), position: 2, name: 'Andere Karte' })]);
  const exported = await exportCollection(d.a);
  expect(exported.pending!.map(p => p.reason).sort()).toEqual(['order', 'order-likely-duplicate']);
  expect(exported.orderImportKeys!.map(k => k.key).sort()).toEqual(['synthetic-order-1', 'synthetic-order-2']);
  await restoreCollection(d.b, JSON.stringify(exported));
  expect(rowsOf(d.db, 'b').map(r => [r.reason, r.itemId]).sort()).toEqual([['order', null], ['order-likely-duplicate', d.item.id]]);
  expect(keysOf(d.db, 'b').sort()).toEqual(['synthetic-order-1', 'synthetic-order-2']);
  expect((await run(d.b, [line(), line({ key: orderKey(2), position: 2 })])).counts).toMatchObject({ new: 0, skippedKey: 2 });
  // Eine Datei mit doppelter Kennung ist manipuliert; ein älterer Export ohne Abschnitt stellt ohne Kennungen wieder her.
  const twice = { ...exported, orderImportKeys: [...exported.orderImportKeys!, exported.orderImportKeys![0]] };
  await expect(restoreCollection(d.c, JSON.stringify(twice))).rejects.toMatchObject({ body: { code: 'INVALID_EXPORT' } });
  const { orderImportKeys: _keys, ...older } = exported; void _keys;
  await restoreCollection(d.c, JSON.stringify(older));
  expect(keysOf(d.db, 'c')).toEqual([]);
});

test('order lines are not part of the import manifest: a later replace of the account import stops', async () => {
  const d = await collectionDb(tmp(), cleanup);
  const plan = { folders: [], ownProducts: [], entries: [{ itemId: d.item.id, ownProductRef: null, quantity: 1, language: 'en', variant: 'plain', condition: 'NM',
    purchaseMinor: null, purchaseCurrency: 'EUR', purchaseDate: null, folderRef: null, note: '' }] };
  await importPlan(d.c, plan, { marker: 'synthetic-import:orders' });
  await run(d.c, [line()]);
  expect(await importPlan(d.c, plan, { marker: 'synthetic-import:orders', replace: {} })).toMatchObject({ status: 'changed' });
  expect(rowsOf(d.db, 'c')).toHaveLength(1);
  expect(d.db.select().from(ownProduct).where(eq(ownProduct.userId, 'c')).all()).toEqual([]);
});
