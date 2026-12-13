import { eq } from 'drizzle-orm';
import { expect, test } from 'vitest';
import { collectionDb } from '../../../tests/helpers/collection';
import { scaled } from '../../../tests/helpers/time';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { addEntry } from '../collection/commands';
import { collectionEntry, ownProduct } from '../db/schema/collection';
import { importCsv } from './csv-import';
import { exportCollection } from './export';
import { restoreCollection } from './restore';
const tmp = useTmpDir(); const cleanup = useCleanup();

// Security-Check TCG-5: Vorschau und Wiederherstellen laufen unter BEGIN IMMEDIATE und dürfen nicht quadratisch mit der Zahl der Posten
// wachsen. Vorher dauerte die Vorschau unten Minuten, die Sortierung beim Wiederherstellen zig Sekunden. Alle Daten sind erfunden.
const day = (i: number) => new Date(Date.UTC(2020, 0, 1) + (i % 2000) * 86_400_000).toISOString().slice(0, 10);

test('a CSV preview of 5,000 rows against 5,000 entries of one product stays fast', async () => {
  const d = await collectionDb(tmp(), cleanup);
  d.db.insert(ownProduct).values({ id: 'own-big', userId: 'a', gameId: 'demo-game', kind: 'sealed', name: 'Erfundenes Display', category: 'booster', languages: ['en'], variants: [], createdAt: 'now' }).run();
  d.db.transaction(tx => { for (let i = 0; i < 5000; i++) tx.insert(collectionEntry).values({ id: `big-${i}`, userId: 'a', ownProductId: 'own-big', quantity: 1, language: 'en', condition: 'sealed',
    purchaseMinor: 1000 + i, purchaseCurrency: 'EUR', purchaseDate: day(i), status: i % 2 ? 'sold' : 'active', createdAt: 'now', updatedAt: 'now' }).run(); });
  const csv = `Name;Menge;Spiel;Kaufpreis;Kaufdatum\n${Array.from({ length: 5000 }, (_, i) => `Erfundenes Display;1;demo-game;${(20000 + i) / 100};${day(i * 7)}`).join('\n')}\n`;
  const started = performance.now();
  const result = await importCsv(d.a, new TextEncoder().encode(csv), { dryRun: true });
  const ms = performance.now() - started;
  process.stdout.write(`${JSON.stringify({ phase: 'csv-preview', rows: 5000, entries: 5000, ms: Math.round(ms) })}\n`);
  expect(result).toMatchObject({ status: 'preview', counts: { rows: 5000, new: 5000, likelyDuplicate: 5000, errors: 0 } });
  expect(ms).toBeLessThan(scaled(10_000));
}, scaled(60_000));

test('restoring 20,000 entries in chains of four, children before their parents, stays fast', async () => {
  const d = await collectionDb(tmp(), cleanup);
  const r = await addEntry(d.a, { itemId: 'sealed-item', language: 'en', condition: 'sealed', quantity: 1, purchaseMinor: 9000 }); if (!('entry' in r)) throw new Error('dup');
  const file = await exportCollection(d.a);
  const sealed = file.entries.find(e => e.id === r.entry.id)!;
  // 5.000 Ketten aus vier Ebenen (Display, Booster, Booster, Inhalt), die tiefste Ebene zuerst.
  const level = (l: number) => Array.from({ length: 5_000 }, (_, i) => ({ ...sealed, id: `l${l}-${i}`, status: l < 3 ? 'opened' as const : 'active' as const,
    statusAt: l < 3 ? '2026-10-01' : null, openedFromEntryId: l ? `l${l - 1}-${i}` : null }));
  const entries = [3, 2, 1, 0].flatMap(level);
  const started = performance.now();
  await restoreCollection(d.b, JSON.stringify({ ...file, entries }));
  const ms = performance.now() - started;
  process.stdout.write(`${JSON.stringify({ phase: 'restore-tree', entries: 20_000, ms: Math.round(ms) })}\n`);
  expect(d.db.select({ id: collectionEntry.id }).from(collectionEntry).where(eq(collectionEntry.userId, 'b')).all()).toHaveLength(20_000);
  expect(ms).toBeLessThan(scaled(5_000));
}, scaled(60_000));
