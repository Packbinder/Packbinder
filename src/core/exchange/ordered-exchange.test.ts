import { eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { collectionDb } from '../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { addEntry } from '../collection/commands';
import { collectionEntry, importPending } from '../db/schema/collection';
import { exportCsv } from './csv';
import { exportCollection } from './export';
import { importPendingOrders, parsePendingFile } from './pending-import';
import { restoreCollection } from './restore';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());

// Spec Bestellt §2: Export und Wiederherstellen tragen den Status samt Bestelldatum, CSV nennt ihn; ältere Exporte bleiben lesbar. Der
// Bestell-Import zählt einen bestellten Posten als Dublette.
async function ordered() {
  const d = await collectionDb(tmp(), cleanup);
  const r = await addEntry(d.a, { ...d.input, quantity: 3, purchaseMinor: 250, purchaseDate: '2026-10-20' }, { ordered: true }); if (!('entry' in r)) throw new Error('dup');
  return d;
}
/** Erfundene Kennung einer Position (das Auslesen berechnet echte als SHA-256). */
const orderKey = (n: number) => `synthetic-order-${n}`;
const restored = (d: Awaited<ReturnType<typeof ordered>>) => d.db.select().from(collectionEntry).where(eq(collectionEntry.userId, 'b')).all();

test('export and restore keep the ordered status and its date', async () => {
  const d = await ordered();
  const file = await exportCollection(d.a);
  expect(file.entries.map(e => [e.status, e.statusAt])).toEqual([['ordered', '2026-10-20']]);
  await restoreCollection(d.b, JSON.stringify(file));
  expect(restored(d).map(e => [e.status, e.statusAt, e.quantity, e.purchaseMinor])).toEqual([['ordered', '2026-10-20', 3, 250]]);
});

test('an older export without status stays readable and restores as active', async () => {
  const d = await ordered();
  const file = await exportCollection(d.a);
  const older = { ...file, entries: file.entries.map(({ status: _s, statusAt: _a, ...e }) => { void _s; void _a; return e; }) };
  await restoreCollection(d.b, JSON.stringify(older));
  expect(restored(d).map(e => [e.status, e.statusAt])).toEqual([['active', null]]);
});

test('a manipulated file with an ordered entry from an opening or an ordered pending row from an opening restores nothing', async () => {
  const d = await ordered();
  const opening = await addEntry(d.a, { itemId: 'sealed-item', quantity: 1, language: 'en', condition: 'sealed' }); if (!('entry' in opening)) throw new Error('dup');
  d.db.update(collectionEntry).set({ status: 'opened', statusAt: '2026-10-21' }).where(eq(collectionEntry.id, opening.entry.id)).run();
  const file = await exportCollection(d.a);
  await expect(restoreCollection(d.b, JSON.stringify({ ...file, entries: file.entries.map(e => (e.status === 'ordered' ? { ...e, openedFromEntryId: opening.entry.id } : e)) }))).rejects.toThrow('INVALID_EXPORT');
  expect(restored(d)).toEqual([]);
  const pending = { id: 'p', reason: 'csv', kind: 'card', gameId: 'demo-game', name: 'Synthetic', setName: null, number: null, category: null, variant: null, language: null, condition: null, quantity: 1,
    purchaseMinor: null, purchaseCurrency: 'EUR', purchaseDate: null, folderId: null, note: '', status: 'ordered', statusAt: '2026-10-21', openedFromEntryId: opening.entry.id, itemId: null, createdAt: '2026-10-21T00:00:00.000Z' };
  await expect(restoreCollection(d.b, JSON.stringify({ ...file, pending: [pending] }))).rejects.toThrow('INVALID_EXPORT');
  await restoreCollection(d.b, JSON.stringify({ ...file, pending: [{ ...pending, openedFromEntryId: null }] }));
  expect(d.db.select().from(importPending).where(eq(importPending.userId, 'b')).all().map(p => [p.status, p.statusAt])).toEqual([['ordered', '2026-10-21']]);
});

test('csv names the ordered status with its date', async () => {
  const d = await ordered();
  const [head, line] = (await exportCsv(d.a)).replace(/^﻿/, '').trim().split('\r\n');
  const columns = head.split(';'); const cells = line.split(';');
  expect(cells[columns.indexOf('Status')]).toBe('ordered');
  expect(cells[columns.indexOf('Statusdatum')]).toBe('2026-10-20');
});

test('the order import counts an ordered entry as likely duplicate and names it in the note', async () => {
  const d = await ordered();
  const file = parsePendingFile({ format: 'packbinder-pending-orders', version: 1, lines: [{ key: orderKey(1), kind: 'card', gameId: 'demo-game', name: 'Demo Card', setName: null, number: null, language: 'en', variant: null, condition: null,
    category: null, quantity: 1, purchaseMinor: 250, purchaseCurrency: 'EUR', purchaseDate: '2026-10-21', shop: 'Erfundener Shop', orderNumber: null, position: 1, sourceKey: null }] });
  expect((await importPendingOrders(d.a, file)).counts.likelyDuplicate).toBe(1);
  expect(d.db.select().from(importPending).where(eq(importPending.userId, 'a')).get()!.note).toContain('(bestellt)');
});
