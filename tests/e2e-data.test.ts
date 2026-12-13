import { eq } from 'drizzle-orm';
import { expect, test } from 'vitest';
import { collectionDb } from './helpers/collection';
import { e2eExport } from './helpers/e2e-data';
import { useCleanup, useTmpDir } from './helpers/tmp';
import { addEntry } from '../src/core/collection/commands';
import { collectionEntry, ownProduct } from '../src/core/db/schema/collection';
import { collectionSnapshot } from '../src/core/db/schema/pricing';
import { exportCollection } from '../src/core/exchange/export';
import { exportSchema } from '../src/core/exchange/format';
import { restoreCollection } from '../src/core/exchange/restore';

const tmp = useTmpDir(); const cleanup = useCleanup();

// Der E2E-Export (A4) ist gültig und kommt beim Wiederherstellen vollständig an, mit Herkunft `restored`.
test('the E2E export restores into an empty account with gaps, source-off days and a gift at 0 €', async () => {
  const d = await collectionDb(tmp(), cleanup);
  await addEntry(d.a, d.input);
  const items = (await exportCollection(d.a)).items;
  const doc = e2eExport(items, '2026-10-22');
  expect(exportSchema.safeParse(doc).success).toBe(true);
  await restoreCollection(d.b, JSON.stringify(doc));
  const entries = d.db.select().from(collectionEntry).where(eq(collectionEntry.userId, 'b')).all();
  expect(entries).toHaveLength(4);
  expect(entries.map(e => e.purchaseMinor).sort()).toEqual([0, 1250, 4000, null].sort());
  expect(d.db.select().from(ownProduct).where(eq(ownProduct.userId, 'b')).all().map(p => p.name)).toEqual(['Synthetische Box']);
  const snapshots = d.db.select().from(collectionSnapshot).where(eq(collectionSnapshot.userId, 'b')).all();
  expect(snapshots).toHaveLength(28);
  expect(snapshots.every(s => s.origin === 'restored')).toBe(true);
  expect(snapshots.filter(s => s.hint.includes('source-off'))).toHaveLength(2);
  expect(snapshots.map(s => s.day)).not.toContain('2026-10-03');
});
