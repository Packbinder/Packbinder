import { afterEach, expect, test, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { collectionDb } from '../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import type { Db } from '../db/client';
import { accountState, collectionEntry, collectionFolder, ownProduct } from '../db/schema/collection';
import { collectionSnapshot } from '../db/schema/pricing';
import { userTheme } from '../db/schema/themes';
import { catalogSetAlias, catalogSourceKey } from '../db/schema/catalog';
import { addEntry } from '../collection/commands';
import { listUnconfirmed } from '../collection/confirm';
import { addOpeningContent } from '../collection/opening';
import { catalogCardsInSet, catalogItemsByKey, importPlan } from './import';
import type { ImportPlan } from './import-plan';

// Schreibweg des Konto-Imports (Spec Umzug §2.1, Plan U3): nur ins genannte leere Konto, eine Transaktion, Marker, zweiter Lauf ändert nichts.
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
const MARKER = 'synthetic-import:0001';
const NO_OPENINGS = { count: 0, unknownCost: 0, manualExceeds: 0 };
function planFor(itemId: string): ImportPlan {
  return {
    folders: [{ ref: '1', name: 'Hauptordner' }],
    ownProducts: [{ ref: 'p1', gameId: 'demo-game', kind: 'sealed', name: 'Synthetic imported box', category: 'booster', languages: ['en'], variants: [] }],
    entries: [
      { itemId, ownProductRef: null, quantity: 2, language: 'en', variant: 'plain', condition: 'NM', purchaseMinor: 150, purchaseCurrency: 'EUR', purchaseDate: '2025-03-04', folderRef: '1', note: 'Synthetic note' },
      { itemId: null, ownProductRef: 'p1', quantity: 1, language: 'en', variant: null, condition: 'sealed', purchaseMinor: 9999, purchaseCurrency: 'EUR', purchaseDate: null, folderRef: null, note: '' },
    ],
  };
}
const rows = (db: Db) => ['collection_entry', 'collection_folder', 'own_product', 'account_state', 'collection_snapshot', 'user_theme']
  .map(table => db.$client.prepare(`SELECT * FROM "${table}" ORDER BY rowid`).all());

test('imports into the named empty account in one go: folders, entries, held own products and marker', async () => {
  const d = await collectionDb(tmp(), cleanup);
  for (let n = 0; n < 5; n++) await addEntry(d.b, { ...d.input, purchaseMinor: n });
  const otherBefore = d.db.select().from(collectionEntry).where(eq(collectionEntry.userId, 'b')).all();
  expect(await importPlan(d.c, planFor(d.item.id), { marker: MARKER })).toEqual({ status: 'imported', target: { marker: 'none', blocking: [], kept: [] }, openings: NO_OPENINGS });
  const entries = d.db.select().from(collectionEntry).where(eq(collectionEntry.userId, 'c')).all().sort((x, y) => y.quantity - x.quantity);
  const folder = d.db.select().from(collectionFolder).where(eq(collectionFolder.userId, 'c')).get()!;
  const product = d.db.select().from(ownProduct).where(eq(ownProduct.userId, 'c')).get()!;
  expect(folder).toMatchObject({ name: 'Hauptordner', nameKey: 'hauptordner' });
  expect(product).toMatchObject({ name: 'Synthetic imported box', state: 'private', sourceRef: null, setId: null });
  expect(product.reviewHeldAt).not.toBeNull();
  expect(entries.map(e => [e.itemId, e.ownProductId, e.quantity, e.variant, e.condition, e.purchaseMinor, e.purchaseCurrency, e.purchaseDate, e.folderId, e.note, e.viaOwnProductId])).toEqual([
    [d.item.id, null, 2, 'plain', 'NM', 150, 'EUR', '2025-03-04', folder.id, 'Synthetic note', null], [null, product.id, 1, null, 'sealed', 9999, 'EUR', null, null, '', null]]);
  expect(d.db.select().from(accountState).where(eq(accountState.userId, 'c')).get()!.restoredExportId).toBe(MARKER);
  // Andere Konten bleiben unberührt und sehen das importierte eigene Produkt nicht in ihrer Prüfliste.
  expect(d.db.select().from(collectionEntry).where(eq(collectionEntry.userId, 'b')).all()).toEqual(otherBefore);
  expect((await listUnconfirmed(d.b)).map(r => r.id)).not.toContain(product.id);
  expect((await listUnconfirmed(d.a)).map(r => r.id)).not.toContain(product.id);
});

test('a second run with the same marker changes nothing', async () => {
  const d = await collectionDb(tmp(), cleanup);
  await importPlan(d.c, planFor(d.item.id), { marker: MARKER });
  const before = rows(d.db);
  expect((await importPlan(d.c, planFor(d.item.id), { marker: MARKER })).status).toBe('already-imported');
  expect(rows(d.db)).toEqual(before);
});

test('an account with entries, folders, own products or addon rows is reported and left unchanged', async () => {
  const d = await collectionDb(tmp(), cleanup);
  await addEntry(d.c, d.input);
  const before = rows(d.db);
  expect(await importPlan(d.c, planFor(d.item.id), { marker: MARKER })).toEqual({ status: 'not-empty', target: { marker: 'none', blocking: ['collection_entry'], kept: [] } });
  expect(rows(d.db)).toEqual(before);
});

test('own themes and daily snapshots do not block and stay; a restore marker from elsewhere does not block either', async () => {
  const d = await collectionDb(tmp(), cleanup);
  d.db.insert(userTheme).values({ id: 'theme-c', userId: 'c', kind: 'file', data: '{}', createdAt: 'now', updatedAt: 'now' }).run();
  d.db.insert(collectionSnapshot).values({ userId: 'c', day: '2026-10-22', gameId: 'demo-game', kind: 'sealed', purchaseFallbackMinor: 1, costMinor: 1, pieces: 1, piecesWithoutValue: 0, sources: {}, priceDay: null, recordedAt: '2026-10-22T12:00:00Z', origin: 'job', timezone: 'Europe/Berlin', hint: [] }).run();
  d.db.insert(accountState).values({ userId: 'c', restoredExportId: 'other-export' }).run();
  expect(await importPlan(d.c, planFor(d.item.id), { marker: MARKER })).toEqual({ status: 'imported', target: { marker: 'other', blocking: [], kept: ['collection_snapshot', 'user_theme'] }, openings: NO_OPENINGS });
  expect(d.db.select().from(userTheme).where(eq(userTheme.userId, 'c')).all()).toHaveLength(1);
  expect(d.db.select().from(collectionSnapshot).where(eq(collectionSnapshot.userId, 'c')).all()).toHaveLength(1);
});

test('the dry run checks everything and writes nothing', async () => {
  const d = await collectionDb(tmp(), cleanup);
  const before = rows(d.db);
  expect(await importPlan(d.c, planFor(d.item.id), { marker: MARKER, dryRun: true })).toEqual({ status: 'dry-run', target: { marker: 'none', blocking: [], kept: [] }, openings: NO_OPENINGS });
  expect(rows(d.db)).toEqual(before);
});

test('an invalid row aborts the whole import without writing anything', async () => {
  const d = await collectionDb(tmp(), cleanup);
  const before = rows(d.db);
  const broken = planFor(d.item.id); broken.entries.push({ ...broken.entries[0], variant: 'not-a-variant' });
  await expect(importPlan(d.c, broken, { marker: MARKER })).rejects.toMatchObject({ body: { code: 'INVALID_VARIANT' } });
  const unknown = planFor('missing-item');
  await expect(importPlan(d.c, unknown, { marker: MARKER })).rejects.toMatchObject({ body: { code: 'NOT_FOUND' } });
  expect(rows(d.db)).toEqual(before);
});

test('catalog lookup by source key returns active items of the game and kind, following aliases', async () => {
  const d = await collectionDb(tmp(), cleanup);
  const key = d.db.select().from(catalogSourceKey).where(eq(catalogSourceKey.itemId, d.item.id)).get()!;
  expect(catalogItemsByKey(d.db, { gameId: 'demo-game', kind: 'card', source: key.source, externalId: key.externalId })).toEqual([{ id: d.item.id, number: d.item.number, variants: d.item.variants, languages: d.item.languages, setId: d.set.id }]);
  expect(catalogItemsByKey(d.db, { gameId: 'demo-game', kind: 'sealed', source: key.source, externalId: key.externalId })).toEqual([]);
  expect(catalogItemsByKey(d.db, { gameId: 'other-game', kind: 'card', source: key.source, externalId: key.externalId })).toEqual([]);
  d.retire();
  expect(catalogItemsByKey(d.db, { gameId: 'demo-game', kind: 'card', source: key.source, externalId: key.externalId })).toEqual([]);
});

// Nachtrag Abgleich §1: Karten eines Sets über die Set-ID (nach Alias-Auflösung), nur aktive Karten des Spiels; die Nummer vergleicht der
// Importer selbst.
test('catalog cards of a set follow set aliases and skip retired cards and other games', async () => {
  const d = await collectionDb(tmp(), cleanup);
  const card = { id: d.item.id, number: d.item.number, variants: d.item.variants, languages: d.item.languages, setId: d.set.id };
  expect(catalogCardsInSet(d.db, { gameId: 'demo-game', setId: d.set.id })).toEqual([card]);
  d.db.insert(catalogSetAlias).values({ oldId: 'old-set-id', newId: d.set.id, reason: 'synthetic', createdAt: '2026-09-01T12:00:00Z' }).run();
  expect(catalogCardsInSet(d.db, { gameId: 'demo-game', setId: 'old-set-id' })).toEqual([card]);
  expect(catalogCardsInSet(d.db, { gameId: 'other-game', setId: d.set.id })).toEqual([]);
  expect(catalogCardsInSet(d.db, { gameId: 'demo-game', setId: 'missing-set' })).toEqual([]);
  d.retire();
  expect(catalogCardsInSet(d.db, { gameId: 'demo-game', setId: d.set.id })).toEqual([]);
});

// Plan Öffnen B1: Plan-interne Posten-Referenzen, Status, Datum und Herkunft; Verteilung über O2 in der Importtransaktion.
// Ohne Preise verteilt die Öffnung gleichmäßig: Display 1000 → vier Booster je 250; der geöffnete Booster-Posten (2 Stück, 500)
// verteilt auf drei Karten 167 + 167 + 166.
function treePlan(itemId: string): ImportPlan {
  const entry = (over: Partial<ImportPlan['entries'][number]>): ImportPlan['entries'][number] => ({ itemId, ownProductRef: null, quantity: 1, language: 'en',
    variant: 'plain', condition: 'NM', purchaseMinor: null, purchaseCurrency: 'EUR', purchaseDate: null, folderRef: null, note: '', ...over });
  const sealed = { itemId: 'sealed-item', variant: null, condition: 'sealed' };
  return { folders: [], ownProducts: [], entries: [
    // Inhalt vor seinem Eltern-Posten: der Import schreibt Eltern zuerst.
    entry({ ref: 'cards', quantity: 3, purchaseMinor: 0, openedFromRef: 'booster' }),
    entry({ ...sealed, ref: 'display', purchaseMinor: 1000, status: 'opened', statusAt: '2025-05-01' }),
    entry({ ...sealed, ref: 'booster', quantity: 2, purchaseMinor: 0, status: 'opened', statusAt: '2025-05-02', openedFromRef: 'display' }),
    entry({ ...sealed, quantity: 2, purchaseMinor: 0, openedFromRef: 'display' }),
    entry({ purchaseMinor: 200, status: 'sold', statusAt: '2025-06-01', note: 'Verkaufspreis 3,00 € (PKMN Studio)' }),
  ] };
}

test('imports openings as a tree with status, date and origin and distributes the cost of the top opening', async () => {
  const d = await collectionDb(tmp(), cleanup);
  expect(await importPlan(d.c, treePlan(d.item.id), { marker: MARKER })).toMatchObject({ status: 'imported', openings: { count: 2, unknownCost: 0, manualExceeds: 0 } });
  const all = d.db.select().from(collectionEntry).where(eq(collectionEntry.userId, 'c')).all();
  const display = all.find(e => e.status === 'opened' && e.openedFromEntryId === null)!;
  const booster = all.find(e => e.status === 'opened' && e.openedFromEntryId === display.id)!;
  expect(display).toMatchObject({ statusAt: '2025-05-01', purchaseMinor: 1000, quantity: 1, purchaseManual: false });
  expect(booster).toMatchObject({ statusAt: '2025-05-02', purchaseMinor: 250, quantity: 2 });
  expect(all.filter(e => e.openedFromEntryId === display.id && e.status === 'active').map(e => [e.purchaseMinor, e.quantity])).toEqual([[250, 2]]);
  expect(all.filter(e => e.openedFromEntryId === booster.id).map(e => [e.purchaseMinor, e.quantity]).sort()).toEqual([[166, 1], [167, 2]]);
  expect(all.find(e => e.status === 'sold')).toMatchObject({ statusAt: '2025-06-01', openedFromEntryId: null, purchaseMinor: 200, note: 'Verkaufspreis 3,00 € (PKMN Studio)' });
  // Aktiver Einstand = Einstand der obersten Öffnung; Stück: aktiv + geöffnet + verkauft = Plan.
  const active = all.filter(e => e.status === 'active');
  expect(active.reduce((sum, e) => sum + e.purchaseMinor! * e.quantity, 0)).toBe(1000);
  expect(active.reduce((s, e) => s + e.quantity, 0) + all.filter(e => e.status !== 'active').reduce((s, e) => s + e.quantity, 0)).toBe(9);
});

// Spec Verkaufen §1: die erste Verteilung eines Imports gibt verkauftem Inhalt seinen Anteil; danach bleibt er eingefroren.
test('sold content of an imported opening gets its share at import and keeps it when content is added later', async () => {
  const d = await collectionDb(tmp(), cleanup);
  const entry = (over: Partial<ImportPlan['entries'][number]>): ImportPlan['entries'][number] => ({ itemId: d.item.id, ownProductRef: null, quantity: 1, language: 'en',
    variant: 'plain', condition: 'NM', purchaseMinor: 0, purchaseCurrency: 'EUR', purchaseDate: null, folderRef: null, note: '', ...over });
  await importPlan(d.c, { folders: [], ownProducts: [], entries: [
    entry({ itemId: 'sealed-item', variant: null, condition: 'sealed', ref: 'display', purchaseMinor: 1000, status: 'opened', statusAt: '2025-05-01' }),
    entry({ openedFromRef: 'display' }), entry({ openedFromRef: 'display', condition: 'EX', status: 'sold', statusAt: '2025-06-01' }),
  ] }, { marker: MARKER });
  const content = () => d.db.select().from(collectionEntry).where(eq(collectionEntry.userId, 'c')).all().filter(e => e.openedFromEntryId).map(e => [e.status, e.condition, e.purchaseMinor]).sort();
  expect(content()).toEqual([['active', 'NM', 500], ['sold', 'EX', 500]]);
  const display = d.db.select().from(collectionEntry).where(eq(collectionEntry.userId, 'c')).all().find(e => e.status === 'opened')!;
  await addOpeningContent(d.c, display.id, [{ itemId: d.item.id, quantity: 1, language: 'en', variant: 'plain', condition: 'GD' }]);
  expect(content()).toEqual([['active', 'GD', 250], ['active', 'NM', 250], ['sold', 'EX', 500]]);
});

test('the dry run of a tree writes nothing; broken trees abort without writing', async () => {
  const d = await collectionDb(tmp(), cleanup);
  const before = rows(d.db);
  expect((await importPlan(d.c, treePlan(d.item.id), { marker: MARKER, dryRun: true })).status).toBe('dry-run');
  expect(rows(d.db)).toEqual(before);
  const broken = (change: (plan: ImportPlan) => void) => { const plan = treePlan(d.item.id); change(plan); return importPlan(d.c, plan, { marker: MARKER }); };
  // Unbekannte Herkunft, doppelte Referenz, Zyklus, Selbstverweis, aktiver Eltern-Posten, geöffnete Karte, ungültiges Datum.
  await expect(broken(p => { p.entries[0].openedFromRef = 'missing'; })).rejects.toMatchObject({ body: { code: 'INVALID_EXPORT' } });
  await expect(broken(p => { p.entries[3].ref = 'booster'; })).rejects.toMatchObject({ body: { code: 'INVALID_EXPORT' } });
  await expect(broken(p => { p.entries[1].openedFromRef = 'booster'; })).rejects.toMatchObject({ body: { code: 'INVALID_EXPORT' } });
  await expect(broken(p => { p.entries[1].openedFromRef = 'display'; })).rejects.toMatchObject({ body: { code: 'INVALID_EXPORT' } });
  await expect(broken(p => { p.entries[1].status = 'active'; })).rejects.toMatchObject({ body: { code: 'INVALID_EXPORT' } });
  await expect(broken(p => { p.entries[0].status = 'opened'; })).rejects.toMatchObject({ body: { code: 'INVALID_EXPORT' } });
  await expect(broken(p => { p.entries[4].statusAt = '2999-01-01'; })).rejects.toMatchObject({ body: { code: 'INVALID_DATE' } });
  expect(rows(d.db)).toEqual(before);
});

test('an opening with unknown cost leaves its content without purchase price', async () => {
  const d = await collectionDb(tmp(), cleanup);
  const plan = treePlan(d.item.id); plan.entries[1].purchaseMinor = null;
  expect(await importPlan(d.c, plan, { marker: MARKER })).toMatchObject({ status: 'imported', openings: { count: 2, unknownCost: 2 } });
  const content = d.db.select().from(collectionEntry).where(eq(collectionEntry.userId, 'c')).all().filter(e => e.openedFromEntryId !== null);
  expect(content.map(e => e.purchaseMinor)).toEqual([null, null, null]);
});
