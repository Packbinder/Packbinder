import { eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { collectionDb } from '../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { addEntry } from '../collection/commands';
import { sellEntry } from '../collection/sale';
import { collectionEntry } from '../db/schema/collection';
import { exportCollection } from './export';
import { restoreCollection } from './restore';
import { exportCsv } from './csv';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());

// Spec Verkaufen §1: Export (JSON und CSV) und Wiederherstellen tragen Verkaufspreis, Währung, Gebühren und Plattform; ältere Exporte
// gelten als unbekannt (`null`). Verkaufsfelder an einem nicht verkauften Posten oder in fremder Währung lehnt das Wiederherstellen ab.
async function sold() {
  const d = await collectionDb(tmp(), cleanup);
  const r = await addEntry(d.a, { ...d.input, quantity: 3, purchaseMinor: 250, note: 'Binder' }); if (!('entry' in r)) throw new Error('dup');
  await sellEntry(d.a, r.entry.id, 2, { date: '2026-10-20', priceMinor: 400, currency: 'EUR', feesMinor: 50, platform: '=Cardmarket' });
  return d;
}
const fields = (rows: { status?: string; quantity: number; saleMinor?: number | null; saleCurrency?: string | null; saleFeesMinor?: number | null; salePlatform?: string | null }[]) =>
  rows.map(r => [r.status, r.quantity, r.saleMinor, r.saleCurrency, r.saleFeesMinor, r.salePlatform]).sort();
const restored = (d: Awaited<ReturnType<typeof sold>>) => d.db.select().from(collectionEntry).where(eq(collectionEntry.userId, 'b')).all();
const SOLD = ['sold', 2, 400, 'EUR', 50, '=Cardmarket']; const ACTIVE = ['active', 1, null, null, null, null];

test('export and restore keep price, currency, fees and platform of a sale', async () => {
  const d = await sold();
  const file = await exportCollection(d.a);
  expect(fields(file.entries)).toEqual([ACTIVE, SOLD]);
  await restoreCollection(d.b, JSON.stringify(file));
  expect(fields(restored(d))).toEqual([ACTIVE, SOLD]);
});

test('an older export without sale fields restores a sale as unknown', async () => {
  const d = await sold();
  const file = await exportCollection(d.a);
  const added = ['saleMinor', 'saleCurrency', 'saleFeesMinor', 'salePlatform'];
  await restoreCollection(d.b, JSON.stringify({ ...file, entries: file.entries.map(e => Object.fromEntries(Object.entries(e).filter(([key]) => !added.includes(key)))) }));
  expect(fields(restored(d))).toEqual([ACTIVE, ['sold', 2, null, null, null, null]]);
});

test('a manipulated file with sale fields on an active entry, an unknown currency or a long platform restores nothing', async () => {
  const d = await sold();
  const file = await exportCollection(d.a);
  const change = (patch: (e: (typeof file.entries)[number]) => object) => ({ ...file, entries: file.entries.map(e => ({ ...e, ...patch(e) })) });
  for (const [name, doc] of [
    ['sale on active', change(e => (e.status === 'active' ? { saleMinor: 1 } : {}))],
    ['platform on active', change(e => (e.status === 'active' ? { salePlatform: 'x' } : {}))],
    ['unknown currency', change(e => (e.status === 'sold' ? { saleCurrency: 'GBP' } : {}))],
    ['negative fees', change(e => (e.status === 'sold' ? { saleFeesMinor: -1 } : {}))],
    ['long platform', change(e => (e.status === 'sold' ? { salePlatform: 'x'.repeat(61) } : {}))],
  ] as const) {
    await expect(restoreCollection(d.b, JSON.stringify(doc)), name).rejects.toThrow();
    expect(restored(d), name).toEqual([]);
  }
});

test('csv names sale price, currency, fees and platform after status and status date', async () => {
  const d = await sold();
  const [head, ...lines] = (await exportCsv(d.a)).replace(/^﻿/, '').trim().split('\r\n');
  const columns = head.split(';');
  expect(columns.slice(-9, -3)).toEqual(['Status', 'Statusdatum', 'Verkaufspreis (Minor je Stück)', 'Verkaufswährung', 'Gebühren (Minor)', 'Plattform']);
  // Die Plattform ist Text: ein führendes = wird wie jede Textzelle entschärft.
  expect(lines.map(l => l.split(';').slice(-9, -3)).sort()).toEqual([['active', '', '', '', '', ''], ['sold', '2026-10-20', '400', 'EUR', '50', "'=Cardmarket"]]);
});
