import { eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { collectionDb } from '../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import type { Db } from '../db/client';
import { collectionEntry, collectionFolder, importPending, ownProduct } from '../db/schema/collection';
import { importPlan } from '../exchange/import';
import type { ImportPending, ImportPlan } from '../exchange/import-plan';
import { addEntry } from './commands';
import { addOpeningContent } from './opening';
import { assignPending, choosePendingLanguage, discardPending, pendingAsOwnProduct, pendingOverview } from './pending';

// Liste „Zu klären“ (Nachtrag Abgleich §2/§4): Zuordnen in einer Transaktion (genau ein Posten, Zeile weg, Doppelaufruf ohne Wirkung,
// Fehler ohne Datenverlust), mit Öffnungsbezug und mit Status verkauft; Sprache wählen, eigenes Produkt, Verwerfen; nur eigene Zeilen.
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());
const held = (over: Partial<ImportPending> = {}): ImportPending => ({ reason: 'unmatched-not-found', kind: 'card', gameId: 'demo-game', name: 'Synthetic pending',
  setName: 'Synthetic set', number: '1', category: null, variant: 'plain', language: 'en', condition: 'NM', quantity: 2, purchaseMinor: 150,
  purchaseCurrency: 'EUR', purchaseDate: '2025-03-04', folderRef: '1', note: 'Synthetic note', ...over });
async function account(pending: ImportPending[] | ((itemId: string) => ImportPending[]), entries: (itemId: string) => ImportPlan['entries'] = () => []) {
  const d = await collectionDb(tmp(), cleanup);
  await importPlan(d.c, { folders: [{ ref: '1', name: 'Hauptordner' }], ownProducts: [], entries: entries(d.item.id),
    pending: typeof pending === 'function' ? pending(d.item.id) : pending }, { marker: 'synthetic-import:pending' });
  const rows = () => d.db.select().from(importPending).where(eq(importPending.userId, 'c')).all();
  const entriesOf = (db: Db = d.db) => db.select().from(collectionEntry).where(eq(collectionEntry.userId, 'c')).all();
  return { ...d, rows, entriesOf };
}
const all = (db: Db) => ['collection_entry', 'import_pending', 'own_product', 'account_rate'].map(t => db.$client.prepare(`SELECT * FROM "${t}" ORDER BY rowid`).all());

test('assign: exactly one entry with the row data, the row is gone, a second call changes nothing', async () => {
  const d = await account([held()]);
  const [row] = d.rows(); const folder = d.db.select().from(collectionFolder).where(eq(collectionFolder.userId, 'c')).get()!;
  expect(row).toMatchObject({ reason: 'unmatched-not-found', name: 'Synthetic pending', quantity: 2, folderId: folder.id, status: 'active', itemId: null });
  const result = await assignPending(d.c, row.id, { itemId: d.item.id });
  expect(result.merged).toBe(false);
  expect(d.entriesOf().map(e => [e.itemId, e.quantity, e.language, e.variant, e.condition, e.purchaseMinor, e.purchaseDate, e.folderId, e.note, e.status]))
    .toEqual([[d.item.id, 2, 'en', 'plain', 'NM', 150, '2025-03-04', folder.id, 'Synthetic note', 'active']]);
  expect(d.rows()).toEqual([]);
  const before = all(d.db);
  await expect(assignPending(d.c, row.id, { itemId: d.item.id })).rejects.toMatchObject({ body: { code: 'NOT_FOUND' } });
  expect(all(d.db)).toEqual(before);
});

test('a failing assign keeps the row and writes nothing; foreign rows are not found', async () => {
  const d = await account([held()]);
  const [row] = d.rows(); const before = all(d.db);
  await expect(assignPending(d.c, row.id, { itemId: d.item.id, variant: 'not-a-variant' })).rejects.toMatchObject({ body: { code: 'INVALID_VARIANT' } });
  await expect(assignPending(d.c, row.id, { itemId: 'missing-item' })).rejects.toMatchObject({ body: { code: 'NOT_FOUND' } });
  // Ohne Ziel und ohne gefundenes Objekt gibt es nichts zuzuordnen.
  await expect(assignPending(d.c, row.id)).rejects.toMatchObject({ body: { code: 'NOT_FOUND' } });
  for (const call of [() => assignPending(d.b, row.id, { itemId: d.item.id }), () => discardPending(d.b, row.id), () => choosePendingLanguage(d.b, row.id, 'en'),
    () => pendingAsOwnProduct(d.b, row.id)]) await expect(call()).rejects.toMatchObject({ body: { code: 'NOT_FOUND' } });
  expect(all(d.db)).toEqual(before);
  expect((await pendingOverview(d.b)).rows).toEqual([]);
});

test('assign keeps the status (sold) and merges an active duplicate like adding', async () => {
  const d = await account([held({ status: 'sold', statusAt: '2025-07-08', note: 'verkauft (PKMN Studio)' }), held({ purchaseMinor: 500, note: '' })]);
  const existing = await addEntry(d.c, { ...d.input, quantity: 3, purchaseMinor: 500, purchaseCurrency: 'EUR', purchaseDate: '2025-03-04',
    folderId: d.db.select().from(collectionFolder).where(eq(collectionFolder.userId, 'c')).get()!.id });
  if (!('entry' in existing)) throw new Error('dup');
  const [sold, duplicate] = d.rows();
  expect((await assignPending(d.c, sold.id, { itemId: d.item.id })).entry).toMatchObject({ status: 'sold', statusAt: '2025-07-08', quantity: 2 });
  const merged = await assignPending(d.c, duplicate.id, { itemId: d.item.id });
  expect(merged).toMatchObject({ merged: true, entry: { id: existing.entry.id, quantity: 5 } });
  expect(d.entriesOf().map(e => [e.status, e.quantity]).sort()).toEqual([['active', 5], ['sold', 2]]);
});

// Gegenlesen PR #61, Befund 1 (high): Zusammenführen nur bei gleicher Notiz, sonst getrennt anlegen (Entscheid Orchestrator); keine Notiz geht verloren.
test('assign merges only with a duplicate of the same note; a different note becomes its own entry', async () => {
  const d = await account([held({ purchaseMinor: 500, note: 'Notiz aus dem Import' }), held({ purchaseMinor: 500, note: '' })]);
  const folderId = d.db.select().from(collectionFolder).where(eq(collectionFolder.userId, 'c')).get()!.id;
  const existing = await addEntry(d.c, { ...d.input, quantity: 3, purchaseMinor: 500, purchaseCurrency: 'EUR', purchaseDate: '2025-03-04', folderId });
  if (!('entry' in existing)) throw new Error('dup');
  const [noted, plain] = d.rows();
  expect(await assignPending(d.c, noted.id, { itemId: d.item.id })).toMatchObject({ merged: false, entry: { quantity: 2, note: 'Notiz aus dem Import' } });
  expect(await assignPending(d.c, plain.id, { itemId: d.item.id })).toMatchObject({ merged: true, entry: { id: existing.entry.id, quantity: 5, note: '' } });
  expect(d.entriesOf().map(e => [e.quantity, e.note]).sort()).toEqual([[2, 'Notiz aus dem Import'], [5, '']]);
});

test('content of an opening goes through the opening: the cost is distributed again', async () => {
  const sealed = { itemId: 'sealed-item', ownProductRef: null, language: 'en', variant: null, condition: 'sealed', purchaseCurrency: 'EUR', purchaseDate: null, folderRef: null, note: '' };
  const card = { itemId: null as string | null, ownProductRef: null, quantity: 1, language: 'en', variant: 'plain', condition: 'NM', purchaseMinor: 0, purchaseCurrency: 'EUR', purchaseDate: null, folderRef: null, note: '' };
  const d = await account(itemId => [held({ openedFromRef: 'display', purchaseMinor: 0, quantity: 1, itemId })], itemId => [
    { ...sealed, ref: 'display', quantity: 1, purchaseMinor: 900, status: 'opened', statusAt: '2025-05-01' }, { ...card, itemId, quantity: 2, openedFromRef: 'display' }]);
  const display = d.entriesOf().find(e => e.status === 'opened')!;
  const [row] = d.rows();
  expect(row.openedFromEntryId).toBe(display.id);
  // Ohne Preise gleichmäßig: vorher 2 Stück je 450, danach 3 Stück zu 300.
  expect(d.entriesOf().filter(e => e.openedFromEntryId).map(e => [e.quantity, e.purchaseMinor])).toEqual([[2, 450]]);
  await assignPending(d.c, row.id);
  const content = d.entriesOf().filter(e => e.openedFromEntryId === display.id);
  expect(content.reduce((sum, e) => sum + e.quantity * e.purchaseMinor!, 0)).toBe(900);
  expect(content.reduce((sum, e) => sum + e.quantity, 0)).toBe(3);
  expect(d.rows()).toEqual([]);
});

// Codeprüfung 02.11.2026 (medium): auch im Inhalt einer Öffnung bleibt eine geöffnete Zeile Sealed.
test('an opened row inside an opening cannot become a card; nothing is written', async () => {
  const sealed = { itemId: 'sealed-item', ownProductRef: null, language: 'en', variant: null, condition: 'sealed', purchaseCurrency: 'EUR', purchaseDate: null, folderRef: null, note: '' };
  const d = await account(() => [held({ kind: 'sealed', category: 'booster', variant: null, condition: 'sealed', quantity: 1, openedFromRef: 'display', status: 'opened', statusAt: '2025-05-02' })],
    () => [{ ...sealed, ref: 'display', quantity: 1, purchaseMinor: 900, status: 'opened', statusAt: '2025-05-01' }]);
  const before = all(d.db);
  await expect(assignPending(d.c, d.rows()[0].id, { itemId: d.item.id, variant: 'plain', condition: 'NM' })).rejects.toThrow('OPENED_STAYS_SEALED');
  expect(all(d.db)).toEqual(before);
});

// Gegenlesen PR #77, Befund 2: ein als verkauft zugeordneter Inhalt bekommt einmal seinen Anteil; eingefrorene Verkäufe bleiben.
test('a sold row assigned into an opening gets its share of the cost once', async () => {
  const sealed = { itemId: 'sealed-item', ownProductRef: null, language: 'en', variant: null, condition: 'sealed', purchaseCurrency: 'EUR', purchaseDate: null, folderRef: null, note: '' };
  const card = { itemId: null as string | null, ownProductRef: null, quantity: 1, language: 'en', variant: 'plain', condition: 'NM', purchaseMinor: 0, purchaseCurrency: 'EUR', purchaseDate: null, folderRef: null, note: '' };
  const d = await account(itemId => [held({ openedFromRef: 'display', quantity: 1, itemId, status: 'sold', statusAt: '2025-06-01' })], itemId => [
    { ...sealed, ref: 'display', quantity: 1, purchaseMinor: 1000, status: 'opened', statusAt: '2025-05-01' }, { ...card, itemId, openedFromRef: 'display' }]);
  const display = d.entriesOf().find(e => e.status === 'opened')!;
  await assignPending(d.c, d.rows()[0].id);
  const content = () => d.entriesOf().filter(e => e.openedFromEntryId === display.id).map(e => [e.status, e.quantity, e.purchaseMinor]).sort();
  expect(content()).toEqual([['active', 1, 500], ['sold', 1, 500]]);
  // Weiterer Inhalt verteilt nur den Rest neu; der Verkauf bleibt bei 500.
  await addOpeningContent(d.c, display.id, [{ itemId: d.item.id, quantity: 1, language: 'en', variant: 'plain', condition: 'EX' }]);
  expect(content()).toEqual([['active', 1, 250], ['active', 1, 250], ['sold', 1, 500]]);
});

test('choose the language for a found object, create an own product (sealed only) and discard', async () => {
  const d = await account([held({ reason: 'language-choice', language: null, itemId: 'will-be-set' }),
    held({ reason: 'unmatched-not-found', kind: 'sealed', name: 'Synthetic box', category: 'booster', variant: null, condition: 'sealed', quantity: 1 }),
    held({ reason: 'other-game' })]);
  const [choice, box, other] = d.rows();
  expect(choice.itemId).toBeNull(); // ein unbekanntes Objekt wird beim Import nicht gemerkt
  d.db.update(importPending).set({ itemId: d.item.id }).where(eq(importPending.id, choice.id)).run();
  await expect(choosePendingLanguage(d.c, choice.id, 'xx')).rejects.toMatchObject({ body: { code: 'INVALID_LANGUAGE' } });
  expect((await choosePendingLanguage(d.c, choice.id, 'en')).entry).toMatchObject({ itemId: d.item.id, language: 'en' });
  await expect(pendingAsOwnProduct(d.c, other.id)).rejects.toMatchObject({ body: { code: 'NOT_ELIGIBLE' } });
  // Gegenlesen PR #61, Befund 3: Sprache, Zustand und Menge lassen sich beim Anlegen nachtragen, wenn die Zeile sie nicht hat.
  d.db.update(importPending).set({ language: null, condition: null, quantity: 0 }).where(eq(importPending.id, box.id)).run();
  await expect(pendingAsOwnProduct(d.c, box.id)).rejects.toMatchObject({ body: { code: 'INVALID_LANGUAGE' } });
  const own = await pendingAsOwnProduct(d.c, box.id, { language: 'en', condition: 'sealed', quantity: 1 });
  expect(own.ownProduct).toMatchObject({ name: 'Synthetic box', category: 'booster', languages: ['en'], state: 'private', reviewHeldAt: null });
  expect(own.entry).toMatchObject({ ownProductId: own.ownProduct.id, quantity: 1, condition: 'sealed' });
  expect(d.db.select().from(ownProduct).where(eq(ownProduct.userId, 'c')).all()).toHaveLength(1);
  await discardPending(d.c, other.id);
  await expect(discardPending(d.c, other.id)).rejects.toMatchObject({ body: { code: 'NOT_FOUND' } });
  expect(d.rows()).toEqual([]);
  expect(await pendingOverview(d.c)).toEqual({ rows: [], heldOwnProducts: [], count: 0, total: 0, page: 1, pages: 1, pageSize: 50 });
});

test('overview lists the rows and the held own products of the account', async () => {
  const d = await collectionDb(tmp(), cleanup);
  await importPlan(d.c, { folders: [], ownProducts: [{ ref: 'p1', gameId: 'demo-game', kind: 'sealed', name: 'Synthetic held', category: 'booster', languages: ['en'], variants: [] }],
    entries: [{ itemId: null, ownProductRef: 'p1', quantity: 1, language: 'en', variant: null, condition: 'sealed', purchaseMinor: null, purchaseCurrency: 'EUR', purchaseDate: null, folderRef: null, note: '' }],
    pending: [held({ folderRef: null })] }, { marker: 'synthetic-import:overview' });
  const overview = await pendingOverview(d.c);
  expect(overview.count).toBe(2);
  expect(overview.rows.map(r => r.name)).toEqual(['Synthetic pending']);
  expect(overview.heldOwnProducts.map(p => p.name)).toEqual(['Synthetic held']);
});

// Gegenlesen #81: Eine Datei bringt bis zu 5.000 Zeilen, die Liste fasst 10.000. Die Seite lädt höchstens eine Seite, die Zahl nennt alle.
test('the overview pages the rows like the collection list and counts all of them', async () => {
  const d = await collectionDb(tmp(), cleanup);
  d.db.insert(importPending).values(Array.from({ length: 53 }, (_, n) => ({ id: `p${String(n).padStart(3, '0')}`, userId: 'c', reason: 'csv', kind: 'card' as const, gameId: 'demo-game', name: 'Synthetic', quantity: 1, createdAt: '2026-10-01T00:00:00.000Z' }))).run();
  const first = await pendingOverview(d.c);
  expect(first).toMatchObject({ count: 53, total: 53, page: 1, pages: 2, pageSize: 50 });
  expect(first.rows).toHaveLength(50);
  const second = await pendingOverview(d.c, { page: 2 });
  expect(second.rows.map(r => r.id)).toEqual(['p050', 'p051', 'p052']);
  // Eine zu große Seite (nach dem Zuordnen der letzten Zeile) landet auf der letzten; Unsinn auf der ersten.
  expect(await pendingOverview(d.c, { page: 9 })).toMatchObject({ page: 2 });
  expect(await pendingOverview(d.c, { page: Number.NaN })).toMatchObject({ page: 1 });
  expect((await pendingOverview(d.b)).rows).toEqual([]);
});
