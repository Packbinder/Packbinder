import { afterEach, expect, test, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { collectionDb } from '../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { moduleFixture, card } from '../../../tests/helpers/catalog';
import { catalogCandidate, catalogItem } from '../db/schema/catalog';
import { catalogConfirmation, ownProduct } from '../db/schema/collection';
import { applyBatch, createApplyRun } from '../catalog/apply';
import { addEntry } from './commands';
import { createOwnProduct } from './products';
import { confirm, listConfirmed, listUnclassified, listUnconfirmed, rejectOwnProduct, retireItem, revokeConfirmation } from './confirm';
import { scaled } from '../../../tests/helpers/time';

// Plan M5 C2: Liste „noch nicht eingeordnet“ mit Ablehnung eigener Produkte, Liste „bestätigt“ mit Rücknahme und Stilllegen.
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
const sealed = { gameId: 'demo-game', kind: 'sealed' as const, name: 'Synthetic box', category: 'booster', languages: ['en'] };
async function setup() {
  const data = await collectionDb(tmp(), cleanup);
  for (let n = 0; n < 5; n++) await addEntry(data.b, { ...data.input, purchaseMinor: n });
  return data;
}
const own = (id: string) => ({ kind: 'own_product' as const, id });

test('every admin function rejects a user, also with a forged admin role', async () => {
  const { b, c } = await setup(); const { ownProduct: product } = await createOwnProduct(c, sealed);
  const forged = { ...b, role: 'admin' as const };
  for (const ctx of [b, forged]) {
    await expect(rejectOwnProduct(ctx, product.id)).rejects.toMatchObject({ body: { code: 'FORBIDDEN' } });
    await expect(listUnclassified(ctx)).rejects.toMatchObject({ body: { code: 'FORBIDDEN' } });
    await expect(listConfirmed(ctx)).rejects.toMatchObject({ body: { code: 'FORBIDDEN' } });
  }
});

test('rejecting an own product keeps it private with its owner and removes it from every review list', async () => {
  const { a, b, c, db } = await setup();
  const { ownProduct: product } = await createOwnProduct(c, sealed);
  await addEntry(c, { ownProductId: product.id, quantity: 1, language: 'en', condition: 'sealed' });
  expect((await listUnclassified(a)).ownProducts.map(p => p.id)).toEqual([product.id]);
  await rejectOwnProduct(a, product.id);
  const row = db.select().from(ownProduct).where(eq(ownProduct.id, product.id)).get()!;
  expect(row).toMatchObject({ state: 'private', userId: c.userId, promotedItemId: null });
  expect(row.rejectedAt).toBeTruthy();
  expect((await listUnclassified(a)).ownProducts).toEqual([]);
  expect((await listUnconfirmed(a)).map(r => r.id)).not.toContain(product.id);
  expect((await listUnconfirmed(b)).map(r => r.id)).not.toContain(product.id);
  // Eine spätere Bestätigung befördert ein abgelehntes Produkt nicht mehr.
  expect(await confirm(b, own(product.id))).toEqual({ outcome: 'recorded' });
  expect(db.select().from(ownProduct).where(eq(ownProduct.id, product.id)).get()!.state).toBe('private');
  await expect(rejectOwnProduct(a, product.id)).rejects.toMatchObject({ body: { code: 'NOT_FOUND' } });
  await expect(rejectOwnProduct(a, 'u_unknown')).rejects.toMatchObject({ body: { code: 'NOT_FOUND' } });
});

test('a promoted product cannot be rejected', async () => {
  const { a, c } = await setup(); const { ownProduct: product } = await createOwnProduct(c, sealed);
  await confirm(a, own(product.id));
  await expect(rejectOwnProduct(a, product.id)).rejects.toMatchObject({ body: { code: 'NOT_FOUND' } });
});

test('the unclassified list shows candidates with missing traits and own products with confirmations, never owners', async () => {
  const { a, b, c, db, set } = await setup();
  applyBatch(db, createApplyRun(moduleFixture, { now: new Date() }), [card({ number: '', sourceKeys: [{ source: 'demo-source', externalId: 'cand-1' }], priceKeys: [] })]);
  const { ownProduct: product } = await createOwnProduct(c, sealed);
  // Eine Bestätigung, die (noch) nicht befördert hat, direkt angelegt; eine zurückgenommene zählt nicht.
  db.insert(catalogConfirmation).values([{ id: 'conf-1', userId: b.userId, subjectKind: 'own_product', subjectId: product.id, createdAt: 'now' },
    { id: 'conf-2', userId: a.userId, subjectKind: 'own_product', subjectId: product.id, createdAt: 'now', revokedAt: 'now' }]).run();
  const list = await listUnclassified(a);
  expect(list.candidates).toEqual([expect.objectContaining({ kind: 'card', gameId: 'demo-game', name: 'Demo Card', setId: set.id, number: '', variants: ['plain'], missing: ['number'] })]);
  expect(list.ownProducts).toEqual([expect.objectContaining({ id: product.id, name: 'Synthetic box', kind: 'sealed', category: 'booster', confirmations: 1 })]);
  const text = JSON.stringify(list);
  for (const leak of ['userId', 'c@example.test', 'Synthetic c', 'record', 'sourceRef']) expect(text).not.toContain(leak);
});

test('confirmed list offers revoke and retire: revoke returns the product to its owner, retire marks the item', async () => {
  const { a, c, db } = await setup(); const { ownProduct: product } = await createOwnProduct(c, sealed);
  expect(await confirm(a, own(product.id))).toEqual({ outcome: 'promoted' });
  const [entry] = (await listConfirmed(a)).rows;
  expect(entry).toMatchObject({ subjectKind: 'own_product', id: product.id, name: 'Synthetic box', state: 'public', itemStatus: 'active', confirmations: 1 });
  expect(JSON.stringify(entry)).not.toMatch(/userId|c@example/);
  await retireItem(a, entry.itemId);
  expect((await listConfirmed(a)).rows[0]).toMatchObject({ itemStatus: 'retired' });
  db.update(catalogItem).set({ status: 'active' }).where(eq(catalogItem.id, entry.itemId)).run();
  await revokeConfirmation(a, own(product.id));
  expect((await listConfirmed(a)).rows).toEqual([]);
  expect(db.select().from(ownProduct).where(eq(ownProduct.id, product.id)).get()).toMatchObject({ state: 'private', userId: c.userId });
  expect((await listUnclassified(a)).ownProducts.map(p => p.id)).toEqual([product.id]);
});

test('approved candidates appear in the confirmed list with their catalog item', async () => {
  const { a, db } = await setup();
  applyBatch(db, createApplyRun(moduleFixture, { now: new Date() }), [card({ number: '', sourceKeys: [{ source: 'demo-source', externalId: 'cand-2' }], priceKeys: [] })]);
  const candidate = db.select().from(catalogCandidate).get()!;
  db.update(catalogCandidate).set({ record: { ...(candidate.record as object), number: '321' } }).where(eq(catalogCandidate.id, candidate.id)).run();
  expect(await confirm(a, { kind: 'candidate', id: candidate.id })).toEqual({ outcome: 'promoted' });
  expect((await listUnclassified(a)).candidates).toEqual([]);
  expect((await listConfirmed(a)).rows).toEqual([expect.objectContaining({ subjectKind: 'candidate', id: candidate.id, name: 'Demo Card', number: '321', itemStatus: 'active', confirmations: 1 })]);
});

// Nachbesserung PR #40 (Codex, medium): Beide Listen blättern in SQL zu 50; jeder Eintrag ist erreichbar und zurücknehmbar.
test('the confirmed list pages by 50: the 105th entry is reachable and can be revoked', async () => {
  const { a, c, db, item } = await setup();
  db.insert(ownProduct).values(Array.from({ length: 105 }, (_, n) => ({ id: `u_conf_${String(n).padStart(3, '0')}`, userId: c.userId, gameId: 'demo-game', kind: 'sealed' as const,
    name: `Box ${n}`, category: 'booster', languages: ['en'], variants: [], state: 'merged' as const, promotedItemId: item.id, createdAt: `2026-10-01T00:00:${String(n % 60).padStart(2, '0')}.${String(n).padStart(3, '0')}Z` }))).run();
  const first = await listConfirmed(a);
  expect(first).toMatchObject({ total: 105, page: 1, pages: 3 }); expect(first.rows).toHaveLength(50);
  const last = await listConfirmed(a, { page: 3 });
  expect(last.rows).toHaveLength(5);
  const seen = new Set([...first.rows, ...(await listConfirmed(a, { page: 2 })).rows, ...last.rows].map(r => r.id));
  expect(seen.size).toBe(105);
  const target = last.rows[4];
  await revokeConfirmation(a, { kind: 'own_product', id: target.id });
  expect(db.select().from(ownProduct).where(eq(ownProduct.id, target.id)).get()).toMatchObject({ state: 'private' });
  expect((await listConfirmed(a)).total).toBe(104);
  // Seiten jenseits des Endes sind leer, ungültige Seitenzahlen gelten als Seite 1.
  expect((await listConfirmed(a, { page: 99 })).rows).toEqual([]);
  expect((await listConfirmed(a, { page: -3 })).page).toBe(1);
});

test('more than 32,766 open candidates: the unclassified list pages in SQL without huge IN lists', async () => {
  const { a, c, db } = await setup();
  const insert = db.$client.prepare("INSERT INTO catalog_candidate (id, game_id, kind, record, record_hash, reason, status, created_at) VALUES (?, 'demo-game', 'card', '{}', ?, 'Synthetic', 'open', ?)");
  db.$client.transaction(() => { for (let n = 0; n < 33000; n++) insert.run(`cand-${String(n).padStart(5, '0')}`, `hash-${n}`, '2026-10-01T00:00:00.000Z'); })();
  const { ownProduct: own } = await createOwnProduct(c, sealed);
  const first = await listUnclassified(a);
  expect(first).toMatchObject({ total: 33001, page: 1, pages: 661 });
  // Eigene Produkte zuerst, dann Kandidaten; je Seite 50 Einträge.
  expect(first.ownProducts.map(p => p.id)).toEqual([own.id]);
  expect(first.candidates).toHaveLength(49);
  const last = await listUnclassified(a, { page: 661 });
  expect(last.ownProducts).toEqual([]);
  expect(last.candidates.map(r => r.id)).toEqual(['cand-32999']);
  expect(last.candidates[0]).toMatchObject({ missing: [], confirmations: 0 });
}, scaled(30000));
