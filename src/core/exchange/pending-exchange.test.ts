import { eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { collectionDb } from '../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { collectionEntry, collectionFolder, importPending } from '../db/schema/collection';
import { exportCollection } from './export';
import { importPlan } from './import';
import { restoreCollection } from './restore';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());

// Nachtrag Abgleich §2/§4: die Liste „Zu klären“ ist Nutzerdaten (Abschnitt `pending`); Wiederherstellen bildet Ordner, Herkunft und
// Objekt auf die neuen IDs ab und lehnt eine Herkunft auf einen nicht geöffneten Posten ab.
async function source() {
  const d = await collectionDb(tmp(), cleanup);
  const row = { reason: 'language-choice', kind: 'card' as const, gameId: 'demo-game', name: 'Synthetic pending', setName: 'Synthetic set', number: '7', category: null,
    variant: 'plain', language: null, condition: 'NM', quantity: 2, purchaseMinor: 120, purchaseCurrency: 'EUR', purchaseDate: '2025-03-04', folderRef: '1',
    note: 'Synthetic note', status: 'sold' as const, statusAt: '2025-06-01', openedFromRef: 'box', itemId: d.item.id };
  await importPlan(d.a, { folders: [{ ref: '1', name: 'Hauptordner' }], ownProducts: [], pending: [row, { ...row, name: 'Synthetic second', openedFromRef: null, itemId: null, folderRef: null }],
    entries: [{ itemId: 'sealed-item', ownProductRef: null, quantity: 1, language: 'en', variant: null, condition: 'sealed', purchaseMinor: 500, purchaseCurrency: 'EUR',
      purchaseDate: null, folderRef: null, note: '', ref: 'box', status: 'opened', statusAt: '2025-05-01' }] }, { marker: 'synthetic-import:exchange' });
  return d;
}

test('export and restore keep the pending list with new IDs, folder, origin and object', async () => {
  const d = await source();
  const file = await exportCollection(d.a);
  expect(file.pending!.map(p => [p.name, p.reason, p.status, p.statusAt, p.quantity, p.itemId])).toEqual([
    ['Synthetic pending', 'language-choice', 'sold', '2025-06-01', 2, d.item.id], ['Synthetic second', 'language-choice', 'sold', '2025-06-01', 2, null]]);
  expect(file.items.map(i => i.id)).toContain(d.item.id);
  await restoreCollection(d.b, JSON.stringify(file));
  const rows = d.db.select().from(importPending).where(eq(importPending.userId, 'b')).all();
  const folder = d.db.select().from(collectionFolder).where(eq(collectionFolder.userId, 'b')).get()!;
  const box = d.db.select().from(collectionEntry).where(eq(collectionEntry.userId, 'b')).get()!;
  expect(rows.map(r => [r.name, r.folderId, r.openedFromEntryId, r.itemId, r.language, r.note])).toEqual([
    ['Synthetic pending', folder.id, box.id, d.item.id, null, 'Synthetic note'], ['Synthetic second', null, null, null, null, 'Synthetic note']]);
  expect(rows.some(r => file.pending!.some(p => p.id === r.id))).toBe(false);
  // Ein älterer Export ohne Liste stellt ohne Zeilen wieder her.
  const { pending: _list, ...older } = file; void _list;
  await restoreCollection(d.c, JSON.stringify(older));
  expect(d.db.select().from(importPending).where(eq(importPending.userId, 'c')).all()).toEqual([]);
});

test('a manipulated export with origin on an active entry or an unknown folder is rejected without change', async () => {
  const d = await source();
  const file = await exportCollection(d.a);
  const active = { ...file, entries: file.entries.map(e => ({ ...e, status: 'active' as const, statusAt: null })) };
  await expect(restoreCollection(d.b, JSON.stringify(active))).rejects.toMatchObject({ body: { code: 'INVALID_EXPORT' } });
  const folder = { ...file, pending: file.pending!.map(p => ({ ...p, folderId: 'missing-folder' })) };
  await expect(restoreCollection(d.b, JSON.stringify(folder))).rejects.toMatchObject({ body: { code: 'NOT_FOUND' } });
  expect(d.db.select().from(importPending).where(eq(importPending.userId, 'b')).all()).toEqual([]);
  expect(d.db.select().from(collectionEntry).where(eq(collectionEntry.userId, 'b')).all()).toEqual([]);
});

// Spec Fremd-Import §4, Abnahme 6: Export und Wiederherstellen tragen `variant_hint` wie die übrigen Felder; ein Export von vorher hat es nicht.
test('export and restore keep the print hint; an older export without it restores without one', async () => {
  const d = await source();
  d.db.update(importPending).set({ variantHint: 'Rainbow Foil' }).where(eq(importPending.name, 'Synthetic second')).run();
  const file = await exportCollection(d.a);
  expect(file.pending!.map(p => p.variantHint)).toEqual([null, 'Rainbow Foil']);
  await restoreCollection(d.b, JSON.stringify(file));
  expect(d.db.select().from(importPending).where(eq(importPending.userId, 'b')).all().map(r => [r.name, r.variantHint])).toEqual([['Synthetic pending', null], ['Synthetic second', 'Rainbow Foil']]);
  const older = { ...file, pending: file.pending!.map(({ variantHint: _hint, ...rest }) => { void _hint; return rest; }) };
  await restoreCollection(d.c, JSON.stringify(older));
  expect(d.db.select().from(importPending).where(eq(importPending.userId, 'c')).all().map(r => r.variantHint)).toEqual([null, null]);
});
