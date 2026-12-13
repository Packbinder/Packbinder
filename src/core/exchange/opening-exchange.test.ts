import { eq } from 'drizzle-orm';
import { expect, test } from 'vitest';
import { collectionDb } from '../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { addEntry } from '../collection/commands';
import { collectionEntry } from '../db/schema/collection';
import { exportCollection } from './export';
import { restoreCollection } from './restore';
import { exportCsv } from './csv';
const tmp = useTmpDir(); const cleanup = useCleanup();

// Spec Öffnen §3: Export und Wiederherstellen tragen Status, Datum, Herkunft und „von Hand“; neue IDs werden abgebildet, ein Baum
// mit fremdem Eltern-Posten, Selbstverweis oder Zyklus wird abgelehnt, ältere Exporte gelten als aktiv.
async function tree() {
  const d = await collectionDb(tmp(), cleanup);
  const add = async (input: Parameters<typeof addEntry>[1]) => { const r = await addEntry(d.a, input); if (!('entry' in r)) throw new Error('dup'); return r.entry; };
  const sealed = { itemId: 'sealed-item', language: 'en', condition: 'sealed' };
  const display = await add({ ...sealed, quantity: 1, purchaseMinor: 9000 });
  const booster = await add({ ...sealed, quantity: 2, purchaseMinor: 4500, note: 'booster' });
  const card = await add({ ...d.input, quantity: 3, purchaseMinor: 700 });
  const set = (id: string, patch: Partial<typeof collectionEntry.$inferInsert>) => d.db.update(collectionEntry).set(patch).where(eq(collectionEntry.id, id)).run();
  set(display.id, { status: 'opened', statusAt: '2026-10-01' });
  set(booster.id, { status: 'opened', statusAt: '2026-10-02', openedFromEntryId: display.id });
  set(card.id, { openedFromEntryId: booster.id, purchaseManual: true });
  return { ...d, display, booster, card };
}
const restored = (d: Awaited<ReturnType<typeof tree>>) => d.db.select().from(collectionEntry).where(eq(collectionEntry.userId, 'b')).all();

test('export and restore keep status, date, origin and manual price with new IDs', async () => {
  const d = await tree();
  const file = await exportCollection(d.a);
  const fields = (id: string) => { const e = file.entries.find(row => row.id === id)!; return [e.status, e.statusAt, e.openedFromEntryId, e.purchaseManual]; };
  expect([d.display.id, d.booster.id, d.card.id].map(fields)).toEqual([
    ['opened', '2026-10-01', null, false], ['opened', '2026-10-02', d.display.id, false], ['active', null, d.booster.id, true]]);
  await restoreCollection(d.b, JSON.stringify(file));
  const rows = restored(d); const byNote = (note: string) => rows.find(r => r.note === note)!;
  const display = rows.find(r => r.purchaseMinor === 9000)!; const booster = byNote('booster'); const card = rows.find(r => r.purchaseMinor === 700)!;
  expect(rows.some(r => [d.display.id, d.booster.id, d.card.id].includes(r.id))).toBe(false);
  expect([display, booster, card].map(r => [r.status, r.statusAt, r.openedFromEntryId, r.purchaseManual])).toEqual([
    ['opened', '2026-10-01', null, false], ['opened', '2026-10-02', display.id, false], ['active', null, booster.id, true]]);
});

test('older exports without the fields restore as active, without origin and not manual', async () => {
  const d = await tree();
  const file = await exportCollection(d.a);
  const added = ['status', 'statusAt', 'openedFromEntryId', 'purchaseManual'];
  const old = { ...file, entries: file.entries.map(e => Object.fromEntries(Object.entries(e).filter(([key]) => !added.includes(key)))) };
  await restoreCollection(d.b, JSON.stringify(old));
  expect(restored(d).map(r => [r.status, r.statusAt, r.openedFromEntryId, r.purchaseManual])).toEqual(Array(3).fill(['active', null, null, false]));
});

test('a manipulated file with a foreign parent, a self reference, a cycle or an invalid parent restores nothing', async () => {
  const d = await tree();
  const file = await exportCollection(d.a);
  const [display, booster, card] = [d.display.id, d.booster.id, d.card.id].map(id => file.entries.find(e => e.id === id)!);
  const variants: [string, typeof file.entries][] = [
    ['foreign parent', [display, booster, { ...card, openedFromEntryId: 'entry-of-someone-else' }]],
    ['self reference', [display, booster, { ...card, openedFromEntryId: card.id }]],
    ['cycle over three', [{ ...display, openedFromEntryId: card.id }, booster, { ...card, status: 'opened', statusAt: '2026-10-03', itemId: display.itemId, variant: null, condition: 'sealed' }]],
    ['active parent', [{ ...display, status: 'active', statusAt: null }, booster, card]],
    ['card as parent', [display, booster, { ...card, openedFromEntryId: null }, { ...card, id: 'child', openedFromEntryId: card.id }]],
    ['opened card', [display, booster, { ...card, status: 'opened', statusAt: '2026-10-03' }]],
  ];
  for (const [name, entries] of variants) {
    await expect(restoreCollection(d.b, JSON.stringify({ ...file, entries })), name).rejects.toThrow();
    expect(restored(d), name).toEqual([]);
  }
});

test('csv names status and status date of every entry', async () => {
  const d = await tree();
  const [head, ...lines] = (await exportCsv(d.a)).replace(/^﻿/, '').trim().split('\r\n');
  const columns = head.split(';'); const status = columns.indexOf('Status');
  expect(columns.slice(-9, -7)).toEqual(['Status', 'Statusdatum']);
  expect(lines.map(l => l.split(';').slice(status, status + 2)).sort()).toEqual([['active', ''], ['opened', '2026-10-01'], ['opened', '2026-10-02']]);
});

test('a chain deeper than 32 openings restores nothing; 32 still restores (Security-Check TCG-5)', async () => {
  const d = await tree();
  const file = await exportCollection(d.a);
  const display = file.entries.find(e => e.id === d.display.id)!;
  const chain = (n: number) => Array.from({ length: n }, (_, i) => ({ ...display, id: `chain-${i}`, openedFromEntryId: i ? `chain-${i - 1}` : null }));
  await expect(restoreCollection(d.b, JSON.stringify({ ...file, entries: chain(34) }))).rejects.toThrow('INVALID_EXPORT');
  expect(restored(d)).toEqual([]);
  await restoreCollection(d.b, JSON.stringify({ ...file, entries: chain(33) }));
  expect(restored(d)).toHaveLength(33);
});
