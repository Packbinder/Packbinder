import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { eq } from 'drizzle-orm';
import { expect, test } from 'vitest';
import { useTmpDir, useCleanup } from '../../../tests/helpers/tmp';
import { collectionDb, seedCollectionUserRows } from '../../../tests/helpers/collection';
import { catalogDb, moduleFixture, card } from '../../../tests/helpers/catalog';
import { CARD_ID, SET_ID, packageRows, testPackage, testKeys, resignTestPackage } from '../../../tests/helpers/catalog-package';
import { catalogAlias, catalogCandidate, catalogItem, catalogPackageConflict, catalogPriceKey, catalogSharedPhoto, catalogSourceKey } from '../db/schema/catalog';
import { catalogLink, collectionEntry, ownProduct, importPending, photoRelease } from '../db/schema/collection';
import { runInTransaction } from '../db/tx';
import { applyCatalogAlias } from '../userdata/instance/catalog-alias';
import { importPackage } from './package-import';
import { verifyPackage } from './package-verify';
import { emptyCatalogData, writeCatalogData, readCatalogData, checkCatalogData, applyCatalogRegister } from './catalog-data';
import { resolveCatalogIdSync } from './ids';
import { applyBatch, createApplyRun } from './apply';
const tmp = useTmpDir(); const cleanup = useCleanup();
const OLD = '01K80000000000000000000003'; const THIRD = '01K80000000000000000000004';
const alias = { oldId: OLD, newId: CARD_ID, reason: 'Synthetic duplicate', createdAt: '2026-10-22T12:00:00.000Z' };
const opts = () => ({ games: ['demo-game'], keysDir: testKeys, signal: new AbortController().signal });
async function aliasPackage(aliases: unknown[] = [alias]) {
  const rows = packageRows(); rows[0].keys[0].externalId = 'set';
  const dir = await testPackage(tmp(), { rows, ids: [
    { id: SET_ID, game: 'demo-game', kind: 'set', status: 'active' },
    ...[CARD_ID, OLD, THIRD].map(id => ({ id, game: 'demo-game', kind: 'card', status: id === CARD_ID ? 'active' : 'withheld' })),
  ] });
  await writeFile(join(dir, 'aliases.jsonl.gz'), gzipSync(aliases.map(a => JSON.stringify(a)).join('\n') + '\n'));
  const index = JSON.parse(await readFile(join(dir, 'index.json'), 'utf8')); index.files.push('aliases.jsonl.gz');
  await writeFile(join(dir, 'index.json'), JSON.stringify(index)); await resignTestPackage(dir); return dir;
}
async function seeded() {
  const { db, item } = await collectionDb(tmp(), cleanup);
  seedCollectionUserRows(db, 'a'); seedCollectionUserRows(db, 'b');
  // Replace the synthetic local card with two already distributed package IDs.
  db.update(catalogItem).set({ id: OLD }).where(eq(catalogItem.id, item.id)).run();
  const old = db.select().from(catalogItem).where(eq(catalogItem.id, OLD)).get()!;
  db.insert(catalogItem).values({ ...old, id: CARD_ID, numberKey: '2', number: '2', variants: ['plain'], nameEn: 'Synthetic target' }).run();
  db.delete(catalogSourceKey).run(); db.delete(catalogPriceKey).run();
  return { db, old };
}
test('entries of both objects and two users end on newId, preserving promotion provenance and all catalog references', async () => {
  const { db } = await seeded();
  db.update(ownProduct).set({ promotedItemId: OLD, state: 'merged' }).where(eq(ownProduct.id, 'u_a')).run();
  db.update(collectionEntry).set({ ownProductId: null, itemId: OLD, viaOwnProductId: 'u_a', variant: 'plain' }).where(eq(collectionEntry.userId, 'a')).run();
  db.update(collectionEntry).set({ ownProductId: null, itemId: CARD_ID, variant: 'plain' }).where(eq(collectionEntry.userId, 'b')).run();
  db.insert(catalogCandidate).values({ id: 'candidate', gameId: 'demo-game', kind: 'card', record: {}, recordHash: 'synthetic', reason: 'test', createdAt: 'now', itemId: OLD }).run();
  db.update(importPending).set({ itemId: OLD }).where(eq(importPending.userId, 'a')).run();
  db.insert(catalogAlias).values({ oldId: 'l_previous', newId: OLD, reason: 'test', createdAt: 'now' }).run();
  for (const itemId of [OLD, CARD_ID]) db.insert(catalogLink).values({ itemId, source: 'demo-source', path: itemId, learnedAt: 'now' }).run();
  await importPackage(db, await aliasPackage(), opts());
  expect(db.select().from(collectionEntry).all().filter(e => ['a', 'b'].includes(e.userId)).map(e => e.itemId)).toEqual([CARD_ID, CARD_ID]);
  expect(db.select().from(collectionEntry).where(eq(collectionEntry.userId, 'a')).get()?.viaOwnProductId).toBe('u_a');
  expect(db.select().from(ownProduct).where(eq(ownProduct.id, 'u_a')).get()?.promotedItemId).toBe(CARD_ID);
  expect(db.select().from(catalogCandidate).get()?.itemId).toBe(CARD_ID);
  expect(db.select().from(importPending).where(eq(importPending.userId, 'a')).get()?.itemId).toBe(CARD_ID);
  expect(db.select().from(catalogLink).all()).toMatchObject([{ itemId: CARD_ID, path: CARD_ID }]);
  expect(resolveCatalogIdSync(db, 'l_previous')).toBe(CARD_ID);
  expect(db.select().from(catalogItem).where(eq(catalogItem.id, OLD)).get()?.status).toBe('retired');
});
test('overlapping price keys keep newId and free combinations and source keys transfer', async () => {
  const { db } = await seeded();
  for (const [itemId, externalId, field] of [[OLD, 'old', 'trend'], [CARD_ID, 'new', 'trend'], [OLD, 'free', 'low']]) db.insert(catalogPriceKey).values({ itemId, externalId, field, source: 'demo-alt', variant: 'plain' }).run();
  db.insert(catalogSourceKey).values({ itemId: OLD, source: 'demo-alt', externalId: 'old-key' }).run();
  await importPackage(db, await aliasPackage(), opts());
  expect(db.select().from(catalogPriceKey).all().filter(k => k.source === 'demo-alt')).toEqual(expect.arrayContaining([
    expect.objectContaining({ itemId: CARD_ID, externalId: 'new', field: 'trend' }), expect.objectContaining({ itemId: CARD_ID, externalId: 'free', field: 'low' }),
  ]));
  expect(db.select().from(catalogPriceKey).where(eq(catalogPriceKey.itemId, OLD)).all()).toEqual([]);
  expect(db.select().from(catalogSourceKey).where(eq(catalogSourceKey.externalId, 'old-key')).get()?.itemId).toBe(CARD_ID);
});
test.each(['variant', 'key'])('%s mismatch leaves alias changes untouched and logs conflict', async kind => {
  const { db } = await seeded();
  db.update(collectionEntry).set({ ownProductId: null, itemId: OLD, variant: kind === 'variant' ? 'foil' : 'plain' }).run();
  if (kind === 'key') for (const [itemId, externalId] of [[OLD, 'old'], [CARD_ID, 'new']]) db.insert(catalogSourceKey).values({ itemId, source: 'demo-alt', externalId }).run();
  const before = db.select().from(collectionEntry).all();
  await importPackage(db, await aliasPackage(), opts());
  expect(db.select().from(collectionEntry).all()).toEqual(before);
  expect(db.select().from(catalogItem).where(eq(catalogItem.id, OLD)).get()?.status).toBe('active');
  expect(db.select().from(catalogAlias).where(eq(catalogAlias.oldId, OLD)).get()).toBeUndefined();
  expect(db.select().from(catalogPackageConflict).all()).toContainEqual(expect.objectContaining({ reason: `alias-${kind}` }));
});
test('idempotent rerun and subsequent sync do not recreate oldId', async () => {
  const { db, old } = await seeded();
  db.insert(catalogSourceKey).values({ itemId: OLD, source: 'demo-source', externalId: 'legacy' }).run();
  const dir = await aliasPackage(); await importPackage(db, dir, opts());
  await importPackage(db, dir, opts());
  applyBatch(db, createApplyRun(moduleFixture, { now: new Date() }), [card({ number: old.number!, sourceKeys: [{ source: 'demo-source', externalId: 'legacy' }], variants: ['plain'], nameEn: 'Synthetic updated after alias', priceKeys: [] })]);
  expect(db.select().from(catalogItem).where(eq(catalogItem.id, CARD_ID)).get()?.nameEn).toBe('Synthetic updated after alias');
  expect(resolveCatalogIdSync(db, OLD)).toBe(CARD_ID);
  expect(db.select().from(catalogItem).where(eq(catalogItem.id, OLD)).get()?.status).toBe('retired');
  expect(db.select().from(catalogSourceKey).where(eq(catalogSourceKey.externalId, 'legacy')).get()?.itemId).toBe(CARD_ID);
});
test('package without aliases verifies; tampered aliases fail checksum', async () => {
  const checked = await verifyPackage(await testPackage(tmp()), testKeys); await checked.cleanup();
  const dir = await aliasPackage(); await appendFile(join(dir, 'aliases.jsonl.gz'), 'tampered');
  await expect(verifyPackage(dir, testKeys)).rejects.toMatchObject({ code: 'CHECKSUM_INVALID' });
});
test.each(['chain', 'cycle', 'unknown', 'kind', 'game', 'duplicate'])('package rejects %s alias before any import', async kind => {
  let aliases = [alias];
  if (kind === 'chain') aliases = [alias, { ...alias, oldId: CARD_ID, newId: THIRD }];
  if (kind === 'cycle') aliases = [alias, { ...alias, oldId: CARD_ID, newId: OLD }];
  if (kind === 'unknown') aliases = [{ ...alias, newId: '01K80000000000000000000999' }];
  if (kind === 'kind') aliases = [{ ...alias, newId: SET_ID }];
  if (kind === 'duplicate') aliases.push(alias);
  const dir = await aliasPackage(aliases);
  if (kind === 'game') {
    const { gunzipSync } = await import('node:zlib');
    const ids = gunzipSync(await readFile(join(dir, 'ids.jsonl.gz'))).toString().trim().split('\n').map(s => JSON.parse(s));
    ids.find(i => i.id === OLD).game = 'other-game'; await writeFile(join(dir, 'ids.jsonl.gz'), gzipSync(ids.map(i => JSON.stringify(i)).join('\n')));
    await resignTestPackage(dir);
  }
  await expect(verifyPackage(dir, testKeys)).rejects.toThrow();
});
async function register() {
  const data = emptyCatalogData();
  data.registry = [OLD, CARD_ID, THIRD].map(id => ({ id, game: 'demo-game', kind: 'card' as const, createdAt: 'now' }));
  // Read the proposed on-disk interface, independent of new TS types.
  const dir = tmp(); await writeCatalogData(dir, data); await import('node:fs/promises').then(fs => fs.mkdir(join(dir, 'aliases')));
  await writeFile(join(dir, 'aliases/demo-game.jsonl'), JSON.stringify(alias) + '\n'); return dir;
}
test.each(['chain', 'cycle', 'active mapping', 'unknown', 'kind', 'game'])('catalog:check rejects %s alias', async kind => {
  const dir = await register();
  if (kind === 'chain' || kind === 'cycle') await appendFile(join(dir, 'aliases/demo-game.jsonl'), JSON.stringify({ ...alias, oldId: CARD_ID, newId: kind === 'cycle' ? OLD : THIRD }) + '\n');
  if (kind === 'active mapping') {
    const data = await readCatalogData(dir); data.mappings.push({ id: OLD, game: 'demo-game', source: 'demo-source', externalId: 'legacy', keyspace: 'item', status: 'active', since: '20261022.1' }); await writeCatalogData(dir, data);
  }
  if (['unknown', 'kind', 'game'].includes(kind)) {
    const data = await readCatalogData(dir);
    if (kind === 'unknown') data.registry = data.registry.filter(r => r.id !== OLD);
    if (kind === 'kind') data.registry.find(r => r.id === OLD)!.kind = 'set';
    if (kind === 'game') data.registry.find(r => r.id === OLD)!.game = 'other-game';
    await writeCatalogData(dir, data);
  }
  await expect(checkCatalogData(dir)).rejects.toThrow();
});
test('aliases are append-only against base and round trip without game in register lines', async () => {
  const dir = await register(); await checkCatalogData(dir);
  execFileSync('git', ['init', '-q', dir]); execFileSync('git', ['-C', dir, 'add', '.']);
  execFileSync('git', ['-C', dir, '-c', 'core.hooksPath=/dev/null', '-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '-qm', 'alias']);
  await writeFile(join(dir, 'aliases/demo-game.jsonl'), '');
  await expect(checkCatalogData(dir, 'HEAD')).rejects.toThrow(/Append-only/);
});
test('apply-register applies alias in build instance with the same conflict rules', async () => {
  const { db } = await seeded(); const dir = await register();
  await applyCatalogRegister(db, await readCatalogData(dir));
  expect(resolveCatalogIdSync(db, OLD)).toBe(CARD_ID);
  await applyCatalogRegister(db, await readCatalogData(dir));
  expect(db.select().from(catalogAlias).where(eq(catalogAlias.oldId, OLD)).all()).toHaveLength(1);
});

test.each(['both', 'old-only', 'empty'])('published alias target carrying old keys imports on %s instance', async state => {
  const { db } = state === 'empty' ? { db: await catalogDb(tmp(), cleanup) } : await seeded();
  if (state === 'old-only') db.delete(catalogItem).where(eq(catalogItem.id, CARD_ID)).run();
  if (state !== 'empty') db.insert(catalogSourceKey).values({ itemId: OLD, source: 'demo-source', externalId: 'card-1' }).run();
  const dir = await aliasPackage();
  if (state !== 'empty') {
    db.update(collectionEntry).set({ ownProductId: null, itemId: OLD, variant: 'plain' }).run();
    // Published target uses the same variant as the synthetic local cards.
    const { gunzipSync } = await import('node:zlib');
    const rows = gunzipSync(await readFile(join(dir, 'demo-game.jsonl.gz'))).toString().trim().split('\n').map(s => JSON.parse(s));
    rows[1].variants = ['plain']; rows[1].fields.variants.value = ['plain'];
    await writeFile(join(dir, 'demo-game.jsonl.gz'), gzipSync(rows.map(r => JSON.stringify(r)).join('\n'))); await resignTestPackage(dir);
  }
  await importPackage(db, dir, opts());
  expect(resolveCatalogIdSync(db, OLD)).toBe(CARD_ID);
  expect(db.select().from(catalogSourceKey).where(eq(catalogSourceKey.externalId, 'card-1')).get()?.itemId).toBe(CARD_ID);
  expect(db.select().from(catalogPackageConflict).all().filter(c => !c.resolvedAt)).toEqual([]);
});

test('former mapping on alias oldId resolves to the surviving ID', async () => {
  const { db } = await seeded(); await importPackage(db, await aliasPackage(), opts());
  const { catalogPackageKey } = await import('../db/schema/catalog');
  db.insert(catalogPackageKey).values({ gameId: 'demo-game', keyspace: 'item', source: 'demo-source', externalId: 'historic', packageId: OLD, status: 'former', version: '20261022.1' }).run();
  const { packageIdsForKeys } = await import('./ids');
  expect([...packageIdsForKeys(db, 'item', 'demo-game', [{ source: 'demo-source', externalId: 'historic' }])]).toEqual([CARD_ID]);
});
test.each(['demo-source', 'demo-alt'])('catalog:check allows an alias transfer of the same %s key', async source => {
  const dir = await register(); const data = await readCatalogData(dir);
  await writeFile(join(dir, 'aliases/demo-game.jsonl'), '');
  data.aliases = []; data.mappings.push({ game: 'demo-game', id: OLD, keyspace: 'item', source, externalId: 'legacy', status: 'active', since: '20261022.1' });
  await writeCatalogData(dir, data); execFileSync('git', ['init', '-q', dir]); execFileSync('git', ['-C', dir, 'add', '.']);
  execFileSync('git', ['-C', dir, '-c', 'core.hooksPath=/dev/null', '-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '-qm', 'mapping']);
  data.aliases = [{ ...alias, game: 'demo-game' }]; data.mappings[0].id = CARD_ID;
  await writeCatalogData(dir, data); await expect(checkCatalogData(dir, 'HEAD')).resolves.toBeUndefined();
});

test('several old IDs may merge into the same target without transient key conflicts', async () => {
  const { db, old } = await seeded();
  db.insert(catalogItem).values({ ...old, id: THIRD, number: '3', numberKey: '3' }).run();
  for (const [itemId, externalId] of [[OLD, 'card-1'], [THIRD, 'third-key']]) db.insert(catalogSourceKey).values({ itemId, source: 'demo-source', externalId }).run();
  const dir = await aliasPackage([alias, { ...alias, oldId: THIRD }]);
  const { gunzipSync } = await import('node:zlib');
  const rows = gunzipSync(await readFile(join(dir, 'demo-game.jsonl.gz'))).toString().trim().split('\n').map(s => JSON.parse(s));
  rows[1].keys.push({ source: 'demo-source', externalId: 'third-key', status: 'active' });
  await writeFile(join(dir, 'demo-game.jsonl.gz'), gzipSync(rows.map(r => JSON.stringify(r)).join('\n'))); await resignTestPackage(dir);
  await importPackage(db, dir, opts());
  expect(resolveCatalogIdSync(db, OLD)).toBe(CARD_ID); expect(resolveCatalogIdSync(db, THIRD)).toBe(CARD_ID);
  expect(db.select().from(catalogPackageConflict).all().filter(c => !c.resolvedAt)).toEqual([]);
});

test('aborted after alias transaction resumes idempotently and preserves entry provenance', async () => {
  const { db } = await seeded(); const dir = await aliasPackage(); const abort = new AbortController(); let batches = 0;
  await expect(importPackage(db, dir, { ...opts(), signal: abort.signal, afterBatch: () => { if (++batches === 2) abort.abort(); } })).rejects.toThrow(/abort/i);
  expect(resolveCatalogIdSync(db, OLD)).toBe(CARD_ID);
  await importPackage(db, dir, opts());
  expect(db.select().from(catalogAlias).where(eq(catalogAlias.oldId, OLD)).all()).toHaveLength(1);
});
test('every foreign key to catalog_item is covered by the alias conflict rules', async () => {
  const db = await catalogDb(tmp(), cleanup);
  const tables = db.$client.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[];
  const references = tables.flatMap(({ name }) => (db.$client.pragma(`foreign_key_list("${name}")`) as { table: string; from: string }[])
    .filter(f => f.table === 'catalog_item').map(f => `${name}.${f.from}`));
  expect(references.sort()).toEqual(['catalog_alias.new_id', 'catalog_candidate.item_id', 'catalog_correction.item_id', 'catalog_correction_proposal.item_id', 'catalog_link.item_id', 'catalog_price_key.item_id', 'catalog_shared_photo.item_id', 'catalog_source_key.item_id', 'collection_entry.item_id', 'import_pending.item_id', 'own_product.promoted_item_id', 'photo_release.item_id', 'wishlist_item.item_id'].sort());
});
test('sealed aliases repoint entries without a card variant', async () => {
  const { db } = await collectionDb(tmp(), cleanup); seedCollectionUserRows(db, 'a');
  db.update(catalogItem).set({ id: OLD }).where(eq(catalogItem.id, 'sealed-item')).run();
  const sealed = db.select().from(catalogItem).where(eq(catalogItem.id, OLD)).get()!;
  db.insert(catalogItem).values({ ...sealed, id: CARD_ID }).run();
  db.update(collectionEntry).set({ ownProductId: null, itemId: OLD }).run();
  const dir = await register(); const data = await readCatalogData(dir); data.registry.forEach(r => { r.kind = 'sealed'; });
  await applyCatalogRegister(db, data);
  expect(db.select().from(collectionEntry).get()).toMatchObject({ itemId: CARD_ID, variant: null });
});

function commitRegister(dir: string) {
  execFileSync('git', ['init', '-q', dir]); execFileSync('git', ['-C', dir, 'add', '.']);
  execFileSync('git', ['-C', dir, '-c', 'core.hooksPath=/dev/null', '-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '-qm', 'register baseline']);
}
test('a later key revocation at an existing alias endpoint passes catalog:check against base', async () => {
  const dir = await register(); commitRegister(dir);
  const data = await readCatalogData(dir);
  data.revocations.push({ game: 'demo-game', keyspace: 'item', source: 'demo-source', externalId: 'revoked', wrongId: CARD_ID, reason: 'Synthetic wrong key', since: '20261022.2' });
  await writeCatalogData(dir, data);
  await expect(checkCatalogData(dir, 'HEAD')).resolves.toBeUndefined();
  await expect(checkCatalogData(dir)).resolves.toBeUndefined();
  const { db } = await seeded(); await applyCatalogRegister(db, data);
  expect(resolveCatalogIdSync(db, OLD)).toBe(CARD_ID);
});
test.each([OLD, CARD_ID])('a new alias rejects a previously revoked endpoint %s against base', async wrongId => {
  const dir = await register(); const data = await readCatalogData(dir);
  data.aliases = []; await writeCatalogData(dir, data); commitRegister(dir);
  data.aliases = [{ ...alias, game: 'demo-game' }];
  data.revocations.push({ game: 'demo-game', keyspace: 'item', source: 'demo-source', externalId: 'revoked', wrongId, reason: 'Synthetic wrong key', since: '20261022.2' });
  await writeCatalogData(dir, data);
  await expect(checkCatalogData(dir, 'HEAD')).rejects.toThrow(/Widerruf/);
});
test('verifyPackage accepts aliases when an endpoint key is later revoked', async () => {
  const dir = await aliasPackage();
  await writeFile(join(dir, 'revocations.jsonl.gz'), gzipSync(JSON.stringify({ keyspace: 'item', source: 'demo-source', externalId: 'revoked', wrongId: CARD_ID }) + '\n'));
  await resignTestPackage(dir);
  const checked = await verifyPackage(dir, testKeys); await checked.cleanup();
});
test.each(['demo-alt', 'demo-source'])('new alias checks active keys of %s on both objects in the base register', async source => {
  const dir = await register(); const data = await readCatalogData(dir); data.aliases = [];
  data.mappings = [OLD, CARD_ID].map((id, i) => ({ game: 'demo-game', id, keyspace: 'item', source, externalId: `key-${i}`, status: 'active', since: '20261022.1' }));
  await writeCatalogData(dir, data); commitRegister(dir);
  data.aliases = [{ ...alias, game: 'demo-game' }]; data.mappings[0].status = 'former';
  await writeCatalogData(dir, data);
  if (source === 'demo-alt') await expect(checkCatalogData(dir, 'HEAD')).rejects.toThrow(/one/);
  else await expect(checkCatalogData(dir, 'HEAD')).resolves.toBeUndefined();
});
test('apply-register reports a keys:one alias conflict and leaves the old object untouched', async () => {
  const { db } = await seeded();
  for (const [itemId, externalId] of [[OLD, 'old'], [CARD_ID, 'new']]) db.insert(catalogSourceKey).values({ itemId, source: 'demo-alt', externalId }).run();
  const findings = await applyCatalogRegister(db, await readCatalogData(await register()));
  expect(findings).toContainEqual(expect.objectContaining({ reason: 'Alias-Konflikt', game: 'demo-game', ownerId: OLD, itemId: CARD_ID }));
  expect(db.select().from(catalogAlias).where(eq(catalogAlias.oldId, OLD)).get()).toBeUndefined();
  expect(db.select().from(catalogItem).where(eq(catalogItem.id, OLD)).get()?.status).toBe('active');
  expect(db.select().from(catalogSourceKey).where(eq(catalogSourceKey.itemId, OLD)).get()?.externalId).toBe('old');
});
test('an admin-retired card still blocks a new primary key with the same print identity', async () => {
  const { retireItem } = await import('../collection/confirm');
  const { db, a, item } = await collectionDb(tmp(), cleanup);
  await retireItem(a, item.id);
  const run = createApplyRun(moduleFixture, { now: new Date() });
  applyBatch(db, run, [card({ sourceKeys: [{ source: 'demo-source', externalId: 'replacement' }], priceKeys: [] })]);
  expect(db.select().from(catalogCandidate).all()).toContainEqual(expect.objectContaining({ reason: 'Dublette' }));
  expect(db.select().from(catalogItem).all().filter(i => i.kind === 'card')).toMatchObject([{ id: item.id, status: 'retired' }]);
  expect(run.result().items.inserted).toBe(0);
});
test('package import retains identity collisions with admin-retired cards', async () => {
  const { retireItem } = await import('../collection/confirm');
  const { db, a, item } = await collectionDb(tmp(), cleanup); await retireItem(a, item.id);
  const rows = packageRows(); rows[0].keys[0].externalId = 'set'; rows[1].numberKey = item.numberKey!;
  rows[1].fields.number!.value = item.number!;
  const dir = await testPackage(tmp(), { rows });
  await importPackage(db, dir, opts());
  expect(db.select().from(catalogPackageConflict).all()).toContainEqual(expect.objectContaining({ reason: 'Identitätskollision' }));
  expect(db.select().from(catalogItem).all().filter(i => i.kind === 'card')).toHaveLength(1);
});
// Spec Bilder B1d (1): ein freigegebenes Foto und offene Anträge folgen dem Alias; hat das Ziel schon ein Foto, bleibt dessen.
test('shared photos and open releases follow an alias without overwriting the target photo', async () => {
  const { db } = await collectionDb(tmp(), cleanup);
  const sealed = db.select().from(catalogItem).where(eq(catalogItem.id, 'sealed-item')).get()!;
  db.insert(catalogItem).values({ ...sealed, id: OLD, slug: 'old' }).run();
  db.insert(catalogSharedPhoto).values({ itemId: OLD, hash: 'old', file: 'shared/old/old.webp', confirmedAt: 'now' }).run();
  db.insert(photoRelease).values({ id: 'r1', userId: 'b', itemId: OLD, hash: 'h', file: 'shared/old/h.webp', createdAt: 'now' }).run();
  db.insert(photoRelease).values({ id: 'r2', userId: 'c', itemId: OLD, hash: 'h', file: 'shared/old/h.webp', createdAt: 'now' }).run();
  db.insert(photoRelease).values({ id: 'r3', userId: 'c', itemId: 'sealed-item', hash: 'h', file: 'shared/x/h.webp', createdAt: 'now' }).run();
  expect(runInTransaction(db, tx => applyCatalogAlias(tx, 'demo-game', 'test', { oldId: OLD, newId: 'sealed-item', reason: 'Paket-Schlüssel', createdAt: 'now' }))).toBe(true);
  expect(db.select().from(catalogSharedPhoto).all()).toEqual([expect.objectContaining({ itemId: 'sealed-item', hash: 'old' })]);
  expect(db.select({ id: photoRelease.id, itemId: photoRelease.itemId }).from(photoRelease).all().sort((a, b) => a.id.localeCompare(b.id))).toEqual([{ id: 'r1', itemId: 'sealed-item' }, { id: 'r3', itemId: 'sealed-item' }]);
});
