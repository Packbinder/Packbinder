import { afterEach, expect, test, vi } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { collectionDb } from '../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { catalogSourceKey } from '../db/schema/catalog';
import { catalogConfirmation, ownProduct } from '../db/schema/collection';
import { promoteOwnProduct } from '../catalog/promote';
import { mergeOwnProductsByKey } from '../userdata/instance/collection';
import { exportCollection } from '../exchange/export';
import { restoreCollection } from '../exchange/restore';
import { user } from '../db/schema/auth';
import { addEntry } from './commands';
import { createOwnProduct, releaseOwnProduct } from './products';
import { approveOwnProduct, confirm, listUnclassified, listUnconfirmed, reviewState } from './confirm';

// Spec Umzug §2.2: importierte eigene Produkte erscheinen in keiner Prüfliste und werden nicht befördert, bis der Eigentümer sie
// zur Prüfung gibt; die Sperre sitzt im gemeinsamen Beförderungsweg und reist mit Export und Wiederherstellen.
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
const sealed = { gameId: 'demo-game', kind: 'sealed' as const, name: 'Synthetic held box', category: 'booster', languages: ['en'] };
const own = (id: string) => ({ kind: 'own_product' as const, id });
async function setup() {
  const data = await collectionDb(tmp(), cleanup);
  for (let n = 0; n < 5; n++) await addEntry(data.b, { ...data.input, purchaseMinor: n });
  const { ownProduct: product } = await createOwnProduct(data.c, sealed);
  await addEntry(data.c, { ownProductId: product.id, quantity: 1, language: 'en', condition: 'sealed' });
  data.db.update(ownProduct).set({ reviewHeldAt: '2026-10-26T00:00:00.000Z' }).where(eq(ownProduct.id, product.id)).run();
  return { ...data, product };
}

test('a held own product appears in no review list, not even for the admin', async () => {
  const { a, b, product } = await setup();
  expect((await listUnconfirmed(b)).map(r => r.id)).not.toContain(product.id);
  expect((await listUnconfirmed(a)).map(r => r.id)).not.toContain(product.id);
  expect((await listUnclassified(a)).ownProducts.map(p => p.id)).not.toContain(product.id);
  expect((await reviewState(b)).open).toBe(0);
});

test('confirming, approving and promoting a held product by its ID is rejected without a trace', async () => {
  const { a, b, db, product } = await setup();
  await expect(confirm(b, own(product.id))).rejects.toMatchObject({ body: { code: 'NOT_FOUND' } });
  await expect(confirm(a, own(product.id))).rejects.toMatchObject({ body: { code: 'NOT_FOUND' } });
  await expect(approveOwnProduct(a, product.id)).rejects.toMatchObject({ body: { code: 'NOT_FOUND' } });
  expect(promoteOwnProduct(db, product.id)).toEqual({ outcome: 'needs-admin', reason: 'REVIEW_HELD' });
  expect(db.select().from(catalogConfirmation).where(eq(catalogConfirmation.subjectId, product.id)).all()).toEqual([]);
  expect(db.select().from(ownProduct).where(eq(ownProduct.id, product.id)).get()).toMatchObject({ state: 'private', promotedItemId: null });
});

test('the source sync does not merge a held product even with a unique key', async () => {
  const { db, product } = await setup();
  db.insert(catalogSourceKey).values({ itemId: 'sealed-item', source: 'demo-source', externalId: 'held-key' }).run();
  db.update(ownProduct).set({ sourceRef: { source: 'demo-source', externalId: 'held-key', evidence: 'unique' } }).where(eq(ownProduct.id, product.id)).run();
  mergeOwnProductsByKey(db, 'demo-game');
  expect(db.select().from(ownProduct).where(eq(ownProduct.id, product.id)).get()).toMatchObject({ state: 'private' });
});

test('only the owner releases a held product; afterwards it is reviewed as usual', async () => {
  const { a, b, c, db, product } = await setup();
  await expect(releaseOwnProduct(b, product.id)).rejects.toMatchObject({ body: { code: 'NOT_FOUND' } });
  expect(db.select().from(ownProduct).where(eq(ownProduct.id, product.id)).get()!.reviewHeldAt).not.toBeNull();
  await releaseOwnProduct(c, product.id);
  expect(db.select().from(ownProduct).where(eq(ownProduct.id, product.id)).get()!.reviewHeldAt).toBeNull();
  await expect(releaseOwnProduct(c, product.id)).rejects.toMatchObject({ body: { code: 'NOT_FOUND' } });
  expect((await listUnconfirmed(b)).map(r => r.id)).toContain(product.id);
  expect(await confirm(b, own(product.id))).toEqual({ outcome: 'recorded' });
  expect(await confirm(a, own(product.id))).toEqual({ outcome: 'promoted' });
});

test('export carries the hold and restoring keeps the product held', async () => {
  const { a, b, c, db, product } = await setup();
  const doc = await exportCollection(c);
  expect(doc.ownProducts.find(p => p.id === product.id)).toMatchObject({ reviewHeld: true });
  const now = new Date('2026-09-01T12:00:00Z');
  db.insert(user).values({ id: 'd', email: 'd@example.test', name: 'Synthetic d', role: 'user', country: 'DE', createdAt: now, updatedAt: now }).run();
  const d = { userId: 'd', role: 'user' as const, db };
  await restoreCollection(d, JSON.stringify(doc));
  const restored = db.select().from(ownProduct).where(and(eq(ownProduct.userId, 'd'))).get()!;
  expect(restored.reviewHeldAt).not.toBeNull();
  expect((await listUnconfirmed(b)).map(r => r.id)).not.toContain(restored.id);
  await expect(confirm(a, own(restored.id))).rejects.toMatchObject({ body: { code: 'NOT_FOUND' } });
  await expect(approveOwnProduct(a, restored.id)).rejects.toMatchObject({ body: { code: 'NOT_FOUND' } });
  // Ältere Exporte ohne das Feld stellen prüfbare Produkte her.
  db.insert(user).values({ id: 'e', email: 'e@example.test', name: 'Synthetic e', role: 'user', country: 'DE', createdAt: now, updatedAt: now }).run();
  const older = { ...doc, ownProducts: doc.ownProducts.map(({ reviewHeld: _held, ...p }) => { void _held; return p; }) };
  await restoreCollection({ userId: 'e', role: 'user', db }, JSON.stringify(older));
  expect(db.select().from(ownProduct).where(eq(ownProduct.userId, 'e')).get()!.reviewHeldAt).toBeNull();
});
