import { afterEach, expect, test, vi } from 'vitest';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import { collectionDb } from '../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { moduleFixture, card } from '../../../tests/helpers/catalog';
import { testPackage, testKeys, packageRows, CARD_ID } from '../../../tests/helpers/catalog-package';
import { user } from '../db/schema/auth';
import { catalogAlias, catalogCandidate, catalogItem, catalogPackageKey, catalogPriceKey, catalogSourceKey } from '../db/schema/catalog';
import { ownProduct, collectionEntry, catalogConfirmation, catalogLink } from '../db/schema/collection';
import { deleteUserRows } from '../auth/account';
import { runInTransaction } from '../db/tx';
import { syncGame } from '../catalog/sync';
import { applyBatch, createApplyRun } from '../catalog/apply';
import { importPackage } from '../catalog/package-import';
import { addEntry, listEntries, updateEntry } from './commands';
import { createOwnProduct, listOwnProducts } from './products';
import { confirm, approveOwnProduct, revokeConfirmation, retireItem, listUnconfirmed, rejectOwnProduct } from './confirm';
import { setConfirmationSettings } from '../settings';

const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); vi.useRealTimers(); });
const sealed = { gameId: 'demo-game', kind: 'sealed' as const, name: 'Synthetic own', category: 'booster', languages: ['en'] };
async function setup(dir = tmp()) {
  const data = await collectionDb(dir, cleanup);
  for (let n = 0; n < 5; n++) await addEntry(data.b, { ...data.input, purchaseMinor: n });
  return { ...data, dir };
}
const subject = (id: string) => ({ kind: 'own_product' as const, id });
// Trusted evidence is seeded directly: outside input must never grant it.
function seedUniqueEvidence(db: Db, id: string, externalId: string) {
  db.update(ownProduct).set({ sourceRef: { source: 'demo-source', externalId, evidence: 'unique' } }).where(eq(ownProduct.id, id)).run();
}
test.each([
  [{ name: ' ' }, 'INVALID_NAME'], [{ name: 'x'.repeat(121) }, 'INVALID_NAME'],
  [{ category: 'unknown' }, 'INVALID_CATEGORY'], [{ languages: [] }, 'INVALID_LANGUAGE'], [{ languages: ['xx'] }, 'INVALID_LANGUAGE'],
  [{ gameId: 'unknown' }, 'UNKNOWN_GAME'], [{ releaseDate: '2026-02-30' }, 'INVALID_DATE'],
  [{ sourceRef: { source: 'demo-source', url: 'http://example.test', evidence: 'none' as const } }, 'INVALID_URL'],
  [{ sourceRef: { source: 'demo-source', url: `https://example.test/${'x'.repeat(500)}`, evidence: 'none' as const } }, 'INVALID_URL'],
])('own product input %j rejects %s', async (patch, code) => {
  const { a } = await setup(); await expect(createOwnProduct(a, { ...sealed, ...patch })).rejects.toMatchObject({ body: { code } });
});
test('product rate does not fall when rows are removed; own lists remain scoped', async () => {
  vi.stubEnv('PRODUCT_LIMIT_PER_HOUR', '1'); const { a, b, db } = await setup();
  const { ownProduct: own } = await createOwnProduct(a, sealed);
  expect(await listOwnProducts(b)).toEqual([]);
  db.delete(ownProduct).where(eq(ownProduct.id, own.id)).run();
  await expect(createOwnProduct(a, sealed)).rejects.toMatchObject({ body: { code: 'RATE_LIMITED' } });
});
test('a user owner cannot confirm; age and entry count thresholds and settings are enforced', async () => {
  const { a, b, c, db } = await setup(); const { ownProduct: own } = await createOwnProduct(a, sealed);
  // Ein Nutzer bestätigt nie sein eigenes Produkt; der Admin darf es (Entscheid Oliver 22.10.2026, confirm.isolation.test.ts).
  const { ownProduct: ofB } = await createOwnProduct(b, sealed);
  await expect(confirm(b, subject(ofB.id))).rejects.toMatchObject({ body: { code: 'NOT_ELIGIBLE' } });
  await expect(confirm(c, subject(own.id))).rejects.toMatchObject({ body: { code: 'NOT_ELIGIBLE' } });
  db.update(user).set({ createdAt: new Date(Date.now() - 14 * 86400000 + 10000) }).where(eq(user.id, b.userId)).run();
  await expect(confirm(b, subject(own.id))).rejects.toMatchObject({ body: { code: 'NOT_ELIGIBLE' } });
  await setConfirmationSettings(a, { confirmMinAgeDays: 0, confirmMinEntries: 5 });
  expect(await confirm(b, subject(own.id))).toEqual({ outcome: 'recorded' });
  expect(await confirm(a, subject(own.id))).toEqual({ outcome: 'promoted' });
  expect(await confirm(b, subject(own.id))).toEqual({ outcome: 'recorded' });
});
test('14 days and five rows permit confirmation; changing the configured row threshold takes effect', async () => {
  const { a, b, db } = await setup(); const first = await createOwnProduct(a, sealed);
  db.update(user).set({ createdAt: new Date(Date.now() - 14 * 86400000) }).where(eq(user.id, b.userId)).run();
  await setConfirmationSettings(a, { confirmMinEntries: 6 });
  await expect(confirm(b, subject(first.ownProduct.id))).rejects.toMatchObject({ body: { code: 'NOT_ELIGIBLE' } });
  await setConfirmationSettings(a, { confirmMinEntries: 5 });
  expect(await confirm(b, subject(first.ownProduct.id))).toEqual({ outcome: 'recorded' });
  expect(await confirm(a, subject(first.ownProduct.id))).toEqual({ outcome: 'promoted' });
});
test('listUnconfirmed hides owner and source URL; confirm returns only outcome', async () => {
  const { a, b, c } = await setup();
  const { ownProduct: own } = await createOwnProduct(a, { ...sealed, sourceRef: { source: 'demo-source', url: 'https://example.test/private-path', evidence: 'none' } });
  await expect(listUnconfirmed(c)).rejects.toMatchObject({ body: { code: 'NOT_ELIGIBLE' } });
  const rows = await listUnconfirmed(b);
  expect(rows).toEqual([expect.objectContaining({ id: own.id, kind: 'sealed', gameId: 'demo-game', name: sealed.name })]);
  expect(JSON.stringify(rows)).not.toContain('userId'); expect(JSON.stringify(rows)).not.toContain('private-path'); expect(JSON.stringify(rows)).not.toContain('sourceRef');
  expect(await confirm(b, subject(own.id))).toEqual({ outcome: 'recorded' });
  expect(await confirm(a, subject(own.id))).toEqual({ outcome: 'promoted' });
});
test('card and sealed without source keys become public, all origins are own, no candidate is created', async () => {
  const { a, b, db, set } = await setup();
  for (const input of [sealed, { ...sealed, kind: 'card' as const, setId: set.id, number: '50', variants: ['plain'], rarity: 'Synthetic' }]) {
    const { ownProduct: own } = await createOwnProduct(a, input);
    await addEntry(a, { ownProductId: own.id, quantity: 1, language: 'en', condition: input.kind === 'card' ? 'NM' : 'sealed', ...(input.kind === 'card' ? { variant: 'plain' } : {}) });
    expect(await confirm(b, subject(own.id))).toEqual({ outcome: 'recorded' });
    expect(await confirm(a, subject(own.id))).toEqual({ outcome: 'promoted' });
    const product = db.select().from(ownProduct).where(eq(ownProduct.id, own.id)).get()!;
    const item = db.select().from(catalogItem).where(eq(catalogItem.id, product.promotedItemId!)).get()!;
    expect(Object.values(item.fieldOrigin).every(origin => origin === 'packbinder')).toBe(true);
    expect(db.select().from(catalogSourceKey).where(eq(catalogSourceKey.itemId, item.id)).all()).toEqual([]);
    expect(await listEntries(a, {})).toContainEqual(expect.objectContaining({ itemId: item.id, ownProductId: null }));
  }
  expect(db.select().from(catalogCandidate).all()).toEqual([]);
});
test('card with unique fake source receives source and manifest price keys', async () => {
  const { a, b, db, set } = await setup();
  const { ownProduct: own } = await createOwnProduct(a, { ...sealed, kind: 'card', setId: set.id, number: '51', variants: ['plain'], sourceRef: { source: 'demo-source', externalId: 'own-51', evidence: 'unique' } });
  seedUniqueEvidence(db, own.id, 'own-51');
  await confirm(b, subject(own.id)); await confirm(a, subject(own.id));
  const itemId = db.select().from(ownProduct).where(eq(ownProduct.id, own.id)).get()!.promotedItemId!;
  expect(itemId).toBeTruthy();
  expect(db.select().from(catalogSourceKey).where(eq(catalogSourceKey.itemId, itemId)).all()).toEqual([{ itemId, source: 'demo-source', externalId: 'own-51' }]);
  expect(db.select().from(catalogPriceKey).where(eq(catalogPriceKey.itemId, itemId)).all()).toEqual([
    { itemId, variant: 'plain', source: 'demo-source', externalId: 'own-51', field: 'avg30' },
    { itemId, variant: 'plain', source: 'demo-source', externalId: 'own-51', field: 'trend' },
  ]);
});
test('ambiguous source reference never becomes a source or price key after confirmation', async () => {
  const { a, b, db } = await setup();
  const { ownProduct: own } = await createOwnProduct(a, { ...sealed, sourceRef: { source: 'demo-source', externalId: 'unproven', url: 'https://example.test/ambiguous', evidence: 'ambiguous' } });
  expect(own.sourceRef).not.toHaveProperty('externalId');
  await confirm(b, subject(own.id)); await confirm(a, subject(own.id));
  const itemId = db.select().from(ownProduct).where(eq(ownProduct.id, own.id)).get()!.promotedItemId!;
  expect(itemId).toBeTruthy();
  expect(db.select().from(catalogSourceKey).where(eq(catalogSourceKey.itemId, itemId)).all()).toEqual([]);
  expect(db.select().from(catalogPriceKey).where(eq(catalogPriceKey.itemId, itemId)).all()).toEqual([]);
});
test('retireItem resolves an old catalog alias in its writing transaction', async () => {
  const { a, db, item } = await setup();
  db.insert(catalogAlias).values({ oldId: 'old-item', newId: item.id, reason: 'synthetic', createdAt: 'now' }).run();
  await retireItem(a, 'old-item');
  expect(db.select().from(catalogItem).where(eq(catalogItem.id, item.id)).get()?.status).toBe('retired');
});
test('identity taken during confirmation needs admin and keeps the confirmation', async () => {
  const { a, b, db, set, item } = await setup();
  await expect(createOwnProduct(a, { ...sealed, kind: 'card', setId: set.id, number: item.number!, variants: ['plain'] })).rejects.toMatchObject({ body: { code: 'IDENTITY_TAKEN', itemId: item.id } });
  const { ownProduct: own } = await createOwnProduct(a, { ...sealed, kind: 'card', setId: set.id, number: '52', variants: ['plain'] });
  applyBatch(db, createApplyRun(moduleFixture, { now: new Date() }), [card({ number: '52', sourceKeys: [{ source: 'demo-source', externalId: 'card-52' }], priceKeys: [] })]);
  expect(await confirm(b, subject(own.id))).toEqual({ outcome: 'recorded' });
  expect(await confirm(a, subject(own.id))).toEqual({ outcome: 'needs-admin' });
  expect(db.select().from(catalogConfirmation).where(eq(catalogConfirmation.subjectId, own.id)).get()).toMatchObject({ revokedAt: null });
  expect(db.select().from(ownProduct).where(eq(ownProduct.id, own.id)).get()).toMatchObject({ state: 'private' });
});
test('existing sealed key merges and revoke restores owner entries while the catalog item stays intact', async () => {
  const { a, b, db } = await setup();
  db.insert(catalogSourceKey).values({ itemId: 'sealed-item', source: 'demo-source', externalId: 'known-sealed' }).run();
  const { ownProduct: own } = await createOwnProduct(a, { ...sealed, sourceRef: { source: 'demo-source', externalId: 'known-sealed', evidence: 'unique' } });
  seedUniqueEvidence(db, own.id, 'known-sealed');
  await addEntry(a, { ownProductId: own.id, quantity: 1, language: 'en', condition: 'sealed' });
  expect(await confirm(b, subject(own.id))).toEqual({ outcome: 'recorded' });
  expect(await confirm(a, subject(own.id))).toEqual({ outcome: 'merged' });
  await revokeConfirmation(a, subject(own.id));
  expect(await listEntries(a, {})).toMatchObject([{ ownProductId: own.id, itemId: null }]);
  expect(db.select().from(catalogItem).where(eq(catalogItem.id, 'sealed-item')).get()).toBeTruthy();
});
test('revoke of a merged product keeps later owner entries with additional languages editable', async () => {
  const { a, db } = await setup();
  db.insert(catalogSourceKey).values({ itemId: 'sealed-item', source: 'demo-source', externalId: 'multilingual' }).run();
  const { ownProduct: own } = await createOwnProduct(a, { ...sealed, sourceRef: { source: 'demo-source', externalId: 'multilingual', evidence: 'unique' } });
  seedUniqueEvidence(db, own.id, 'multilingual');
  await approveOwnProduct(a, own.id);
  const result = await addEntry(a, { ownProductId: own.id, quantity: 1, language: 'de', condition: 'sealed' });
  if (!('entry' in result)) throw new Error('entry missing');
  await revokeConfirmation(a, subject(own.id));
  expect(await updateEntry(a, result.entry.id, { quantity: 2 })).toMatchObject({ ownProductId: own.id, language: 'de', quantity: 2 });
});
test('revoke local-only demotes and removes keys, price keys, links and aliases', async () => {
  const { a, b, db } = await setup(); const { ownProduct: own } = await createOwnProduct(a, { ...sealed, sourceRef: { source: 'demo-source', externalId: 'own-sealed', evidence: 'unique' } });
  seedUniqueEvidence(db, own.id, 'own-sealed');
  await addEntry(a, { ownProductId: own.id, quantity: 1, language: 'en', condition: 'sealed' });
  const promoted = await approveOwnProduct(a, own.id); if (promoted.outcome === 'needs-admin') throw new Error('promotion missing');
  db.insert(catalogLink).values({ itemId: promoted.itemId, source: 'demo-source', path: '/synthetic', learnedAt: 'now' }).run();
  db.insert(catalogAlias).values({ oldId: 'old-own', newId: promoted.itemId, reason: 'test', createdAt: 'now' }).run();
  await revokeConfirmation(a, subject(own.id));
  expect(await listEntries(a, {})).toMatchObject([{ ownProductId: own.id, itemId: null }]);
  expect(db.select().from(catalogItem).where(eq(catalogItem.id, promoted.itemId)).get()).toBeUndefined();
  for (const table of [catalogSourceKey, catalogPriceKey, catalogLink]) expect(db.select().from(table).where(eq(table.itemId, promoted.itemId)).all()).toEqual([]);
  expect(db.select().from(catalogAlias).where(eq(catalogAlias.newId, promoted.itemId)).all()).toEqual([]);
  await expect(confirm(b, subject('missing'))).rejects.toMatchObject({ body: { code: 'NOT_FOUND' } });
});
test.each(['foreign', 'package'] as const)('revoke with %s involvement preserves public item', async reason => {
  const { a, b, db } = await setup(); const { ownProduct: own } = await createOwnProduct(a, sealed);
  const result = await approveOwnProduct(a, own.id); if (result.outcome === 'needs-admin') throw new Error('promotion missing');
  if (reason === 'foreign') await addEntry(b, { itemId: result.itemId, quantity: 1, language: 'en', condition: 'sealed' });
  else db.insert(catalogPackageKey).values({ keyspace: 'item', gameId: sealed.gameId, source: 'demo-source', externalId: 'mapped', packageId: result.itemId, status: 'active', version: '20261022.1' }).run();
  await revokeConfirmation(a, subject(own.id));
  expect(db.select().from(catalogItem).where(eq(catalogItem.id, result.itemId)).get()).toBeTruthy();
  await retireItem(a, result.itemId);
  await expect(addEntry(b, { itemId: result.itemId, quantity: 1, language: 'en', condition: 'sealed' })).rejects.toMatchObject({ body: { code: 'NOT_FOUND' } });
});
test('owner deleted then admin revokes: foreign entries and catalog item remain intact', async () => {
  const { a, b, c, db } = await setup(); const { ownProduct: own } = await createOwnProduct(c, sealed);
  const result = await approveOwnProduct(a, own.id); if (result.outcome === 'needs-admin') throw new Error('promotion missing');
  await addEntry(b, { ownProductId: own.id, quantity: 2, language: 'en', condition: 'sealed' });
  const before = await listEntries(b, {});
  expect(before.find(entry => entry.itemId === result.itemId)).toMatchObject({ viaOwnProductId: own.id });
  runInTransaction(db, tx => deleteUserRows(tx, c.userId));
  await revokeConfirmation(a, subject(own.id));
  expect(await listEntries(b, {})).toEqual(before.map(entry => ({ ...entry, viaOwnProductId: null })));
  expect(db.select().from(catalogItem).where(eq(catalogItem.id, result.itemId)).get()).toBeTruthy();
});
test('foreign user cannot add on private own product but can use it once public', async () => {
  const { a, b } = await setup(); const { ownProduct: own } = await createOwnProduct(a, sealed);
  const input = { ownProductId: own.id, quantity: 1, language: 'en', condition: 'sealed' };
  await expect(addEntry(b, input)).rejects.toMatchObject({ body: { code: 'NOT_FOUND' } });
  const result = await approveOwnProduct(a, own.id); if (result.outcome === 'needs-admin') throw new Error('promotion missing');
  expect(await addEntry(b, input)).toMatchObject({ entry: { itemId: result.itemId, ownProductId: null } });
});
test('complete candidate is approved; incomplete candidate needs admin and retains confirmation', async () => {
  const { b, db } = await setup(); const run = createApplyRun(moduleFixture, { now: new Date() });
  applyBatch(db, run, [card({ number: '', sourceKeys: [{ source: 'demo-source', externalId: 'candidate-1' }], priceKeys: [] })]);
  const candidate = db.select().from(catalogCandidate).get()!;
  expect(await confirm(b, { kind: 'candidate', id: candidate.id })).toEqual({ outcome: 'needs-admin' });
  db.update(catalogCandidate).set({ record: { ...(candidate.record as object), number: '123' } }).where(eq(catalogCandidate.id, candidate.id)).run();
  expect(await confirm(b, { kind: 'candidate', id: candidate.id })).toEqual({ outcome: 'promoted' });
  expect(db.select().from(catalogConfirmation).where(eq(catalogConfirmation.subjectId, candidate.id)).get()).toBeTruthy();
});
test('unconfirmed candidates project set and category without exposing their raw source record', async () => {
  const { b, db, set } = await setup();
  applyBatch(db, createApplyRun(moduleFixture, { now: new Date() }), [card({ number: '', sourceKeys: [{ source: 'demo-source', externalId: 'unconfirmed-card' }], priceKeys: [] })]);
  const rows = await listUnconfirmed(b);
  expect(rows).toEqual([expect.objectContaining({ subjectKind: 'candidate', setId: set.id, category: null, name: 'Demo Card' })]);
  expect(rows[0]).not.toHaveProperty('record'); expect(rows[0]).not.toHaveProperty('userId');
});
test('later sync with the same key merges a private own product and repoints entries', async () => {
  const { a, db, dir, set } = await setup();
  db.delete(catalogSourceKey).where(eq(catalogSourceKey.source, 'demo-source')).run();
  const { ownProduct: own } = await createOwnProduct(a, { ...sealed, kind: 'card', setId: set.id, number: '99', variants: ['plain'], sourceRef: { source: 'demo-source', externalId: 'card', evidence: 'unique' } });
  seedUniqueEvidence(db, own.id, 'card');
  await addEntry(a, { ownProductId: own.id, quantity: 1, language: 'en', condition: 'NM', variant: 'plain' });
  await syncGame({ dataDir: dir, gameId: 'demo-game', version: 'test', signal: new AbortController().signal });
  const product = db.select().from(ownProduct).where(eq(ownProduct.id, own.id)).get()!;
  expect(product).toMatchObject({ state: 'merged' });
  expect(await listEntries(a, {})).toMatchObject([{ itemId: product.promotedItemId, ownProductId: null }]);
});
// Nachbesserung PR #40 (Codex, medium): Eine Ablehnung durch den Admin wird weder vom Quellenabgleich noch vom Paketimport
// umgangen; das Produkt bleibt privat beim Eigentümer, seine Posten bleiben am eigenen Produkt.
test('a rejected own product is not merged by a later sync with the same key', async () => {
  const { a, c, db, dir, set } = await setup();
  db.delete(catalogSourceKey).where(eq(catalogSourceKey.source, 'demo-source')).run();
  const { ownProduct: own } = await createOwnProduct(c, { ...sealed, kind: 'card', setId: set.id, number: '99', variants: ['plain'], sourceRef: { source: 'demo-source', externalId: 'card', evidence: 'unique' } });
  seedUniqueEvidence(db, own.id, 'card');
  await addEntry(c, { ownProductId: own.id, quantity: 1, language: 'en', condition: 'NM', variant: 'plain' });
  await rejectOwnProduct(a, own.id);
  await syncGame({ dataDir: dir, gameId: 'demo-game', version: 'test', signal: new AbortController().signal });
  expect(db.select().from(ownProduct).where(eq(ownProduct.id, own.id)).get()).toMatchObject({ state: 'private', promotedItemId: null, userId: c.userId });
  expect(await listEntries(c, {})).toMatchObject([{ itemId: null, ownProductId: own.id }]);
});
test('a rejected own product is not merged by a package import with the same key', async () => {
  const { a, c, db, set } = await setup();
  const { ownProduct: own } = await createOwnProduct(c, { ...sealed, kind: 'card', setId: set.id, number: '60', variants: ['plain'], sourceRef: { source: 'demo-source', externalId: 'card-1', evidence: 'unique' } });
  seedUniqueEvidence(db, own.id, 'card-1');
  await addEntry(c, { ownProductId: own.id, quantity: 1, language: 'en', condition: 'NM', variant: 'plain' });
  await rejectOwnProduct(a, own.id);
  const rows = packageRows(); rows[1] = { ...rows[1], variants: ['plain'], priceKeys: [], fields: { nameEn: { value: 'Synthetic', origin: 'demo-source' }, number: { value: '1', origin: 'demo-source' }, variants: { value: ['plain'], origin: 'demo-source' } } };
  await importPackage(db, await testPackage(tmp(), { rows }), { games: ['demo-game'], keysDir: testKeys, signal: new AbortController().signal });
  expect(db.select().from(ownProduct).where(eq(ownProduct.id, own.id)).get()).toMatchObject({ state: 'private', promotedItemId: null });
  expect(await listEntries(c, {})).toMatchObject([{ itemId: null, ownProductId: own.id }]);
});
test('package import with the same fake source key merges a private own product', async () => {
  const { a, db, set } = await setup();
  const { ownProduct: own } = await createOwnProduct(a, { ...sealed, kind: 'card', setId: set.id, number: '60', variants: ['plain'], sourceRef: { source: 'demo-source', externalId: 'card-1', evidence: 'unique' } });
  seedUniqueEvidence(db, own.id, 'card-1');
  await addEntry(a, { ownProductId: own.id, quantity: 1, language: 'en', condition: 'NM', variant: 'plain' });
  const rows = packageRows(); rows[1] = { ...rows[1], variants: ['plain'], priceKeys: [], fields: { nameEn: { value: 'Synthetic', origin: 'demo-source' }, number: { value: '1', origin: 'demo-source' }, variants: { value: ['plain'], origin: 'demo-source' } } };
  await importPackage(db, await testPackage(tmp(), { rows }), { games: ['demo-game'], keysDir: testKeys, signal: new AbortController().signal });
  expect(await listEntries(a, {})).toMatchObject([{ itemId: CARD_ID, ownProductId: null }]);
  expect(db.select().from(collectionEntry).where(eq(collectionEntry.userId, a.userId)).get()?.itemId).toBe(CARD_ID);
});
test('concurrent addEntry during revoke on independent connections preserves consistency', async () => {
  const { a, b, db, dir } = await setup(); const { ownProduct: own } = await createOwnProduct(a, sealed);
  const result = await approveOwnProduct(a, own.id); if (result.outcome === 'needs-admin') throw new Error('promotion missing');
  const child = fork(resolve('tests/helpers/collection-revoker.ts'), [dir, own.id], {
    execArgv: ['--import', 'tsx'], env: { ...process.env, PACKBINDER_TEST_MODULES: '1' }, stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
  });
  cleanup(() => child.kill()); const exited = once(child, 'exit'); await once(child, 'message');
  const completed = once(child, 'message'); child.send('go');
  const entry = await addEntry(b, { itemId: result.itemId, quantity: 1, language: 'en', condition: 'sealed' }).catch(error => error as { body: { code: string } });
  await completed; await exited;
  if ('body' in entry) expect(entry.body.code).toBe('NOT_FOUND');
  else {
    expect(entry).toHaveProperty('entry');
    expect(db.select().from(catalogItem).where(eq(catalogItem.id, result.itemId)).get()).toBeTruthy();
  }
  expect(db.$client.pragma('foreign_key_check')).toEqual([]);
});
test('confirmation rate applies atomically and revoking does not refund it', async () => {
  vi.stubEnv('CONFIRM_LIMIT_PER_HOUR', '1'); const { a, b } = await setup();
  const first = await createOwnProduct(a, sealed); const second = await createOwnProduct(a, { ...sealed, name: 'Synthetic second' });
  await confirm(b, subject(first.ownProduct.id)); await confirm(a, subject(first.ownProduct.id)); await revokeConfirmation(a, subject(first.ownProduct.id));
  await expect(confirm(b, subject(second.ownProduct.id))).rejects.toMatchObject({ body: { code: 'RATE_LIMITED' } });
});

test.each(['card', 'sealed'] as const)('outside %s input cannot grant unique evidence or source/price keys', async kind => {
  const { a, b, db, set } = await setup();
  const { ownProduct: own } = await createOwnProduct(a, { ...sealed, kind,
    ...(kind === 'card' ? { setId: set.id, number: '71', variants: ['plain'] } : {}),
    sourceRef: { source: 'demo-source', externalId: 'untrusted-unique', evidence: 'unique' } });
  expect(own.sourceRef).toEqual({ source: 'demo-source', evidence: 'none' });
  await confirm(b, subject(own.id)); await confirm(a, subject(own.id));
  const itemId = db.select().from(ownProduct).where(eq(ownProduct.id, own.id)).get()!.promotedItemId!;
  expect(itemId).toBeTruthy();
  expect(db.select().from(catalogSourceKey).where(eq(catalogSourceKey.itemId, itemId)).all()).toEqual([]);
  expect(db.select().from(catalogPriceKey).where(eq(catalogPriceKey.itemId, itemId)).all()).toEqual([]);
});
test('outside unique without an external ID is downgraded instead of trusted', async () => {
  const { a } = await setup();
  expect((await createOwnProduct(a, { ...sealed, sourceRef: { source: 'demo-source', evidence: 'unique' } })).ownProduct.sourceRef)
    .toEqual({ source: 'demo-source', evidence: 'none' });
});
test('revoke merged own product keeps an earlier direct quantity-three entry on the catalog item', async () => {
  const { a, db } = await setup();
  const direct = await addEntry(a, { itemId: 'sealed-item', quantity: 3, language: 'en', condition: 'sealed' });
  if (!('entry' in direct)) throw new Error('direct entry missing');
  db.insert(catalogSourceKey).values({ itemId: 'sealed-item', source: 'demo-source', externalId: 'provenance' }).run();
  const { ownProduct: own } = await createOwnProduct(a, sealed); seedUniqueEvidence(db, own.id, 'provenance');
  const indirect = await addEntry(a, { ownProductId: own.id, quantity: 1, language: 'en', condition: 'sealed' });
  if (!('entry' in indirect)) throw new Error('own entry missing');
  await approveOwnProduct(a, own.id);
  await revokeConfirmation(a, subject(own.id));
  expect(await listEntries(a, {})).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: direct.entry.id, itemId: 'sealed-item', ownProductId: null, quantity: 3, viaOwnProductId: null }),
    expect.objectContaining({ id: indirect.entry.id, itemId: null, ownProductId: own.id, quantity: 1, viaOwnProductId: null }),
  ]));
});
test.each(['promoted', 'merged'] as const)('%s references retain provenance through edits and keep direct merges separate', async outcome => {
  const { a, db } = await setup();
  const { ownProduct: own } = await createOwnProduct(a, sealed);
  if (outcome === 'merged') {
    db.insert(catalogSourceKey).values({ itemId: 'sealed-item', source: 'demo-source', externalId: 'reference' }).run();
    seedUniqueEvidence(db, own.id, 'reference');
  }
  const promoted = await approveOwnProduct(a, own.id); if (promoted.outcome === 'needs-admin') throw new Error('promotion missing');
  const direct = await addEntry(a, { itemId: promoted.itemId, quantity: 3, language: 'en', condition: 'sealed' });
  const via = await addEntry(a, { ownProductId: own.id, quantity: 1, language: 'en', condition: 'sealed' }, { merge: true });
  if (!('entry' in direct) || !('entry' in via)) throw new Error('entry missing');
  expect(via.entry).toMatchObject({ itemId: promoted.itemId, viaOwnProductId: own.id, quantity: 1 });
  expect(via.entry.id).not.toBe(direct.entry.id);
  expect(await updateEntry(a, via.entry.id, Object.assign({ quantity: 2 }, { viaOwnProductId: 'forged' }))).toMatchObject({ viaOwnProductId: own.id });
  await revokeConfirmation(a, subject(own.id));
  expect(await listEntries(a, {})).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: direct.entry.id, itemId: promoted.itemId, quantity: 3, viaOwnProductId: null }),
    expect.objectContaining({ id: via.entry.id, ownProductId: own.id, quantity: 2, viaOwnProductId: null }),
  ]));
});
test.each(['sync', 'package'] as const)('revoked trusted evidence stays private after the next %s', async mode => {
  const { a, db, dir, set } = await setup();
  const key = mode === 'sync' ? 'card' : 'card-1';
  const { ownProduct: own } = await createOwnProduct(a, { ...sealed, kind: 'card', setId: set.id, number: '72', variants: ['plain'] });
  seedUniqueEvidence(db, own.id, key);
  await addEntry(a, { ownProductId: own.id, quantity: 1, language: 'en', condition: 'NM', variant: 'plain' });
  let packageRun = 0;
  const run = async () => {
    if (mode === 'sync') await syncGame({ dataDir: dir, gameId: 'demo-game', version: 'test', signal: new AbortController().signal });
    else {
      const rows = packageRows(); rows[1] = { ...rows[1], variants: ['plain'], priceKeys: [], fields: { nameEn: { value: 'Synthetic', origin: 'demo-source' }, number: { value: '1', origin: 'demo-source' }, variants: { value: ['plain'], origin: 'demo-source' } } };
      await importPackage(db, await testPackage(tmp(), { rows, version: `20261022.${++packageRun}` }), { games: ['demo-game'], keysDir: testKeys, signal: new AbortController().signal });
    }
  };
  await run(); expect(db.select().from(ownProduct).where(eq(ownProduct.id, own.id)).get()?.state).toBe('merged');
  await revokeConfirmation(a, subject(own.id));
  expect(db.select().from(ownProduct).where(eq(ownProduct.id, own.id)).get()?.sourceRef?.evidence).toBe('none');
  await run();
  expect(db.select().from(ownProduct).where(eq(ownProduct.id, own.id)).get()).toMatchObject({ state: 'private', promotedItemId: null });
  expect(await listEntries(a, {})).toMatchObject([{ ownProductId: own.id, itemId: null }]);
});
test('candidate confirmation can be revoked while its catalog item and entries remain', async () => {
  const { a, b, db } = await setup();
  applyBatch(db, createApplyRun(moduleFixture, { now: new Date() }), [card({ number: '', sourceKeys: [{ source: 'demo-source', externalId: 'revoke-candidate' }], priceKeys: [] })]);
  const candidate = db.select().from(catalogCandidate).get()!;
  db.update(catalogCandidate).set({ record: { ...(candidate.record as object), number: '73' } }).where(eq(catalogCandidate.id, candidate.id)).run();
  await confirm(b, { kind: 'candidate', id: candidate.id });
  const itemId = db.select().from(catalogCandidate).where(eq(catalogCandidate.id, candidate.id)).get()!.itemId!;
  await addEntry(a, { itemId, quantity: 1, language: 'en', variant: 'plain', condition: 'NM' });
  const before = await listEntries(a, {});
  await revokeConfirmation(a, { kind: 'candidate', id: candidate.id });
  expect(await listEntries(a, {})).toEqual(before);
  expect(db.select().from(catalogItem).where(eq(catalogItem.id, itemId)).get()).toBeTruthy();
  expect(db.select().from(catalogConfirmation).where(eq(catalogConfirmation.subjectId, candidate.id)).get()?.revokedAt).not.toBeNull();
});

test('editing an entry through an old item alias preserves its own-product provenance', async () => {
  const { a, db } = await setup(); const { ownProduct: own } = await createOwnProduct(a, sealed);
  const promoted = await approveOwnProduct(a, own.id); if (promoted.outcome === 'needs-admin') throw new Error('promotion missing');
  const row = await addEntry(a, { ownProductId: own.id, quantity: 1, language: 'en', condition: 'sealed' });
  if (!('entry' in row)) throw new Error('entry missing');
  db.insert(catalogAlias).values({ oldId: 'provenance-alias', newId: promoted.itemId, reason: 'synthetic', createdAt: 'now' }).run();
  expect(await updateEntry(a, row.entry.id, { itemId: 'provenance-alias', quantity: 2 })).toMatchObject({ viaOwnProductId: own.id });
});
