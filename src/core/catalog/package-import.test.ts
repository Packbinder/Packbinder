import { appendFile, copyFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { eq } from 'drizzle-orm';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { catalogDb, moduleFixture, numbered, setRecord, card } from '../../../tests/helpers/catalog';
import { CARD_ID, SET_ID, packageRows, testKeys, testPackage, resignTestPackage } from '../../../tests/helpers/catalog-package';
import { catalogAlias, catalogItem, catalogPackageConflict, catalogPackageKey, catalogPackageState, catalogSet, catalogSetImport, catalogSetAlias, catalogSourceKey, catalogSetKey, catalogPriceKey } from '../db/schema/catalog';
import { applyBatch, createApplyRun } from './apply';
import { importPackage } from './package-import';
import { searchCatalogAndOwn } from '../collection/repo/list';
const tmp = useTmpDir(); const cleanup = useCleanup();
const opts = () => ({ games: ['demo-game'], keysDir: testKeys, signal: new AbortController().signal });
test('offline install is idempotent, keeps local fields and imports prices without values', async () => {
  const db = await catalogDb(tmp(), cleanup); const dir = await testPackage(tmp());
  await importPackage(db, dir, opts());
  expect(db.select().from(catalogItem).all()).toMatchObject([{ id: CARD_ID, setId: SET_ID, nameEn: 'Synthetic Card' }]);
  db.update(catalogItem).set({ nameEn: 'Locally loaded' }).run();
  await importPackage(db, dir, opts()); expect(db.select().from(catalogItem).get()?.nameEn).toBe('Locally loaded');
  expect(db.select().from(catalogPackageState).get()?.status).toBe('complete');
});
test('renames local set and card in place including foreign keys and aliases; former is positive evidence', async () => {
  const db = await catalogDb(tmp(), cleanup); applyBatch(db, createApplyRun(moduleFixture, { now: new Date() }), [setRecord, numbered(1)]);
  const oldSet = db.select().from(catalogSet).get()!.id; const oldCard = db.select().from(catalogItem).get()!.id;
  const rows = packageRows(); rows[0].keys[0].externalId = 'set'; rows[1].keys[0].status = 'former';
  await importPackage(db, await testPackage(tmp(), { rows }), opts());
  expect(db.select().from(catalogSetAlias).get()).toMatchObject({ oldId: oldSet, newId: SET_ID });
  expect(db.select().from(catalogAlias).get()).toMatchObject({ oldId: oldCard, newId: CARD_ID });
  expect(db.select().from(catalogItem).get()).toMatchObject({ id: CARD_ID, setId: SET_ID });
  expect(db.select().from(catalogSourceKey).get()?.itemId).toBe(CARD_ID);
});
test('identity alone never merges; dependent cards are withheld and later conflicts resolve', async () => {
  const db = await catalogDb(tmp(), cleanup); applyBatch(db, createApplyRun(moduleFixture, { now: new Date() }), [setRecord]);
  const rows = packageRows(); rows[0].fields.code!.value = 'demo-set';
  await importPackage(db, await testPackage(tmp(), { rows }), opts());
  expect(db.select().from(catalogSet).get()?.id).toMatch(/^l_/); expect(db.select().from(catalogItem).all()).toEqual([]);
  expect(db.select().from(catalogPackageConflict).all()).toHaveLength(2);
  await importPackage(db, await testPackage(tmp(), { rows: [], version: '20261020.2' }), opts());
  expect(db.select().from(catalogPackageConflict).all().every(c => c.resolvedAt)).toBe(true);
});
test('keyOnly stores mappings, subsequent loader uses package IDs', async () => {
  const db = await catalogDb(tmp(), cleanup); const rows = packageRows(); rows[0].keys[0].externalId = 'set';
  rows.forEach(r => { r.keyOnly = true; r.fields = {}; delete r.numberKey; delete r.variants; });
  await importPackage(db, await testPackage(tmp(), { rows }), opts());
  expect(db.select().from(catalogItem).all()).toEqual([]);
  applyBatch(db, createApplyRun(moduleFixture, { now: new Date() }), [setRecord, numbered(1)]);
  expect(db.select().from(catalogItem).get()?.id).toBe(CARD_ID);
});
test.each(['foreign', 'signature', 'checksum', 'format', 'duplicate900', 'key950', 'missingSet', 'older', 'revoked'])('%s package writes nothing, including state and mappings', async bad => {
  const db = await catalogDb(tmp(), cleanup); const rows = packageRows();
  if (bad === 'duplicate900' || bad === 'key950') for (let n = 2; n < 960; n++) rows.push({ ...structuredClone(rows[1]), id: `01K80000000000000000${String(n + 1000).padStart(6, '0')}`, numberKey: String(n), fields: { ...rows[1].fields, number: { value: String(n), origin: 'demo-source' } }, keys: [{ source: 'demo-source', externalId: `x-${n}`, status: 'active' }] });
  const ids = rows.map(e => ({ id: e.id, game: 'demo-game', kind: e.kind, status: 'active' }));
  if (bad === 'duplicate900') rows[900].id = rows[1].id;
  if (bad === 'key950') rows[950].keys = [{ ...rows[1].keys[0], status: 'former' }];
  if (bad === 'missingSet') rows[1].setId = '01K80000000000000000000999';
  const dir = await testPackage(tmp(), { rows, ids, key: bad === 'foreign' ? 'foreign' : 'test', format: bad === 'format' ? 2 : 1 });
  let keysDir = testKeys;
  if (bad === 'revoked') { keysDir = tmp(); await mkdir(keysDir, { recursive: true }); await copyFile(join(testKeys, 'test.pub'), join(keysDir, 'test.pub')); await writeFile(join(keysDir, 'revoked.txt'), 'test.pub'); }
  if (bad === 'signature') await writeFile(join(dir, 'SHA256SUMS.sig'), 'broken');
  if (bad === 'checksum') await appendFile(join(dir, 'demo-game.jsonl.gz'), 'truncated');
  if (bad === 'older') db.insert(catalogPackageState).values({ gameId: 'demo-game', version: '20261020.10', format: 'catalog/v1', status: 'complete', startedAt: 'now' }).run();
  const before = db.select().from(catalogPackageState).all();
  if (bad === 'duplicate900') await expect(importPackage(db, dir, { ...opts(), keysDir })).rejects.toMatchObject({ code: 'ID_INVALID' });
  else await expect(importPackage(db, dir, { ...opts(), keysDir })).rejects.toThrow();
  expect(db.select().from(catalogItem).all()).toEqual([]); expect(db.select().from(catalogPackageKey).all()).toEqual([]); expect(db.select().from(catalogPackageState).all()).toEqual(before);
});
test('aborted after batch three resumes same version with the uninterrupted end state', async () => {
  const db = await catalogDb(tmp(), cleanup); const rows = packageRows();
  for (let n = 2; n < 350; n++) rows.push({ ...structuredClone(rows[1]), id: `01K80000000000000000${String(n + 1000).padStart(6, '0')}`, numberKey: String(n), fields: { ...rows[1].fields, number: { value: String(n), origin: 'demo-source' } }, keys: [{ source: 'demo-source', externalId: `x-${n}`, status: 'active' }] });
  const dir = await testPackage(tmp(), { rows }); const abort = new AbortController(); let batches = 0;
  await expect(importPackage(db, dir, { ...opts(), signal: abort.signal, afterBatch: () => { if (++batches === 3) abort.abort(); } })).rejects.toThrow(/abort/i);
  expect(db.select().from(catalogPackageState).get()?.status).toBe('importing');
  await importPackage(db, dir, opts()); expect(db.select().from(catalogItem).all()).toHaveLength(349);
  expect(db.select().from(catalogPackageState).get()?.status).toBe('complete');
  const uninterrupted = await catalogDb(tmp(), cleanup); await importPackage(uninterrupted, dir, opts());
  for (const table of [catalogSet, catalogItem, catalogSetKey, catalogSourceKey, catalogPriceKey, catalogPackageKey, catalogPackageState, catalogPackageConflict]) {
    const snapshot = (connection: typeof db) => connection.select().from(table).all().map(row => JSON.stringify(Object.fromEntries(Object.entries(row).filter(([key]) => !['createdAt', 'updatedAt', 'startedAt', 'finishedAt'].includes(key))))).sort();
    expect(snapshot(db)).toEqual(snapshot(uninterrupted));
  }
  expect(await readFile(join(dir, 'manifest.json'), 'utf8')).toContain('20261020.1');
});

test.each(['knownForeign', 'otherKind', 'oneSourceConflict', 'twoOwners', 'revokedOwner'])('conflict %s preserves local objects', async scenario => {
  const db = await catalogDb(tmp(), cleanup); const rows = packageRows(); rows[0].keys[0].externalId = 'set';
  applyBatch(db, createApplyRun(moduleFixture, { now: new Date() }), [setRecord, numbered(1), numbered(2)]);
  const first = db.select().from(catalogItem).all().find(i => i.numberKey === '1')!;
  const second = db.select().from(catalogItem).all().find(i => i.numberKey === '2')!;
  if (scenario === 'knownForeign') db.update(catalogItem).set({ id: CARD_ID }).where(eq(catalogItem.id, second.id)).run();
  if (scenario === 'otherKind') db.update(catalogItem).set({ kind: 'sealed' }).where(eq(catalogItem.id, first.id)).run();
  if (scenario === 'twoOwners') {
    rows[1].keys.push({ source: 'demo-source', externalId: 'card-2', status: 'active' });
    rows[1].numberKey = '999'; rows[1].fields.number!.value = '999'; // No identity collision can mask the two-owner check.
  }
  if (scenario === 'oneSourceConflict') { db.insert(catalogSourceKey).values({ itemId: first.id, source: 'demo-alt', externalId: 'old' }).run(); rows[1].keys.push({ source: 'demo-alt', externalId: 'new', status: 'active' }); }
  const revocations = scenario === 'revokedOwner' ? [{ keyspace: 'item', source: 'demo-source', externalId: 'card-1', wrongId: '01K80000000000000000000003' }] : [];
  if (scenario === 'revokedOwner') db.update(catalogItem).set({ id: '01K80000000000000000000003' }).where(eq(catalogItem.id, first.id)).run();
  const before = db.select().from(catalogItem).all().map(i => ({ ...i, setId: null }));
  const ids = [...rows.map(e => ({ id: e.id, game: 'demo-game', kind: e.kind, status: 'active' })), ...(scenario === 'revokedOwner' ? [{ id: '01K80000000000000000000003', game: 'demo-game', kind: 'card', status: 'withheld' }] : [])];
  await importPackage(db, await testPackage(tmp(), { rows, revocations, ids }), opts());
  expect(db.select().from(catalogItem).all().map(i => ({ ...i, setId: null }))).toEqual(before);
  expect(db.select().from(catalogPackageConflict).all().some(c => c.packageId === CARD_ID && (scenario !== 'revokedOwner' || c.reason === 'widerrufene Zuordnung'))).toBe(true);
  if (scenario === 'twoOwners') expect(db.select().from(catalogPackageConflict).all().find(c => c.packageId === CARD_ID)?.reason).toBe('Schlüssel belegt');
});

test('package sets remain partial and item slugs use the same set code, number and sealed name as local loading', async () => {
  const db = await catalogDb(tmp(), cleanup); const rows = packageRows();
  rows.push({ id: '01K80000000000000000000003', kind: 'sealed', setId: SET_ID, category: 'box', keyOnly: false, keys: [{ source: 'demo-source', externalId: 'box', status: 'active' }], priceKeys: [], fields: { nameEn: { value: 'Synthetic Box / Special!', origin: 'demo-source' } } });
  rows.push({ ...structuredClone(rows[2]), id: '01K80000000000000000000004', setId: undefined, keys: [{ source: 'demo-source', externalId: 'loose-box', status: 'active' }] });
  await importPackage(db, await testPackage(tmp(), { rows }), opts());
  expect(db.select().from(catalogSetImport).get()).toMatchObject({ setId: SET_ID, status: 'partial' });
  expect(db.select().from(catalogItem).all().map(i => i.slug)).toEqual(['demo-game/SET/1', 'demo-game/SET/synthetic-box-special', 'demo-game/products/synthetic-box-special']);
});

test('a correctly signed but truncated gzip writes nothing', async () => {
  const db = await catalogDb(tmp(), cleanup); const dir = await testPackage(tmp());
  const bytes = await readFile(join(dir, 'demo-game.jsonl.gz')); await writeFile(join(dir, 'demo-game.jsonl.gz'), bytes.subarray(0, bytes.length - 8)); await resignTestPackage(dir);
  await expect(importPackage(db, dir, opts())).rejects.toThrow();
  expect(db.select().from(catalogPackageKey).all()).toEqual([]); expect(db.select().from(catalogPackageState).all()).toEqual([]);
});

test('newer package fills empty local fields and structural values without replacing loaded contents', async () => {
  const db = await catalogDb(tmp(), cleanup); const rows = packageRows();
  await importPackage(db, await testPackage(tmp(), { rows }), opts());
  rows[1].fields.nameEn = { value: 'Replacement forbidden', origin: 'demo-source' };
  rows[1].fields.nameDe = { value: 'Ergänzter Name', origin: 'demo-source' };
  await importPackage(db, await testPackage(tmp(), { rows, version: '20261020.2' }), opts());
  expect(db.select().from(catalogItem).get()).toMatchObject({ nameEn: 'Synthetic Card', nameDe: 'Ergänzter Name' });
  expect(db.select().from(catalogItem).get()?.nameSearch).toContain('erganzter');
});

test('a one-key source cannot have two active keys on one object', async () => {
  const db = await catalogDb(tmp(), cleanup); const rows = packageRows(); rows[1].keys.push({ source: 'demo-alt', externalId: 'a', status: 'active' }, { source: 'demo-alt', externalId: 'b', status: 'active' });
  await expect(importPackage(db, await testPackage(tmp(), { rows }), opts())).rejects.toThrow();
  expect(db.select().from(catalogPackageState).all()).toEqual([]);
});

test('keyOnly package ownership skips an ambiguous secondary key even before its owner is loaded', async () => {
  const db = await catalogDb(tmp(), cleanup); const rows = packageRows();
  rows[0].keys[0].externalId = 'set'; rows[1].keys = [{ source: 'demo-source', externalId: 'card', status: 'active' }, { source: 'cardmarket', externalId: '100', status: 'active' }];
  const secondId = '01K80000000000000000000003';
  rows.push({ ...structuredClone(rows[1]), id: secondId, keys: [{ source: 'demo-source', externalId: 'second', status: 'active' }] });
  for (const row of rows) { row.keyOnly = true; row.fields = {}; row.priceKeys = []; delete row.numberKey; delete row.variants; }
  await importPackage(db, await testPackage(tmp(), { rows }), opts());
  const run = createApplyRun(moduleFixture, { now: new Date() });
  applyBatch(db, run, [setRecord, card({ number: '2', sourceKeys: [{ source: 'demo-source', externalId: 'second' }, { source: 'cardmarket', externalId: '100' }] }), card()]);
  expect(db.select().from(catalogItem).all().map(i => i.id).sort()).toEqual([CARD_ID, secondId].sort());
  expect(db.select().from(catalogSourceKey).where(eq(catalogSourceKey.source, 'cardmarket')).all()).toMatchObject([{ itemId: CARD_ID, externalId: '100' }]);
  expect(db.select().from(catalogPriceKey).all()).toMatchObject([{ itemId: CARD_ID, externalId: '100' }]);
  expect(run.result().ambiguousKeys).toEqual([{ source: 'cardmarket', externalId: '100', ownerId: CARD_ID, itemId: secondId }]);
  expect(run.result().candidates.created).toBe(0);
});


test('an unrelated large package never opens its payload or delays the selected game', async () => {
  const db = await catalogDb(tmp(), cleanup); const rows = packageRows();
  for (let n = 2; n < 4000; n++) rows.push({ ...structuredClone(rows[1]), id: `01K80000000000000000${String(n + 1000).padStart(6, '0')}`, numberKey: String(n), fields: { ...rows[1].fields, number: { value: String(n), origin: 'demo-source' } }, keys: [{ source: 'demo-source', externalId: `x-${n}`, status: 'active' }] });
  const dir = await testPackage(tmp(), { games: { 'other-game': rows } });
  // An unavailable payload is a deterministic stand-in for slow I/O/validation.
  // Only the signed manifest is needed to exclude a game; no DB write is allowed.
  await rename(join(dir, 'other-game.jsonl.gz'), join(dir, 'other-game.unavailable'));
  expect(await importPackage(db, dir, opts())).toEqual({ skipped: 'no-matching-games' });
  for (const table of [catalogItem, catalogSet, catalogPackageKey, catalogPackageState]) expect(db.select().from(table).all()).toEqual([]);
  // An explicit verification-only call must still validate the entire payload.
  await expect(importPackage(db, dir, { ...opts(), games: [] })).rejects.toThrow();
});

test.each(['manifest', 'signature'])('an unauthenticated %s cannot skip a selected package game', async bad => {
  const db = await catalogDb(tmp(), cleanup); const dir = await testPackage(tmp());
  if (bad === 'manifest') {
    const manifest = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8'));
    manifest.games = {}; await writeFile(join(dir, 'manifest.json'), JSON.stringify(manifest));
  } else await writeFile(join(dir, 'SHA256SUMS.sig'), 'broken');
  await expect(importPackage(db, dir, opts())).rejects.toMatchObject({ code: bad === 'manifest' ? 'CHECKSUM_INVALID' : 'SIGNATURE_INVALID' });
  expect(db.select().from(catalogPackageState).all()).toEqual([]);
});

test('complete requested games skip payload validation but still authenticate index and manifest', async () => {
  const db = await catalogDb(tmp(), cleanup); const dir = await testPackage(tmp());
  await importPackage(db, dir, opts());
  await appendFile(join(dir, 'demo-game.jsonl.gz'), 'not revalidated');
  await expect(importPackage(db, dir, opts())).resolves.toMatchObject({ skipped: 'already-complete' });
  await appendFile(join(dir, 'index.json'), ' ');
  await expect(importPackage(db, dir, opts())).rejects.toMatchObject({ code: 'CHECKSUM_INVALID' });
});
test('manifest preflight requires the signed index even without matching games', async () => {
  const db = await catalogDb(tmp(), cleanup); const dir = await testPackage(tmp());
  await rename(join(dir, 'index.json'), join(dir, 'removed-index.json'));
  await expect(importPackage(db, dir, { ...opts(), games: ['absent'] })).rejects.toThrow();
});
test('only requested entry streams are schema checked; hashes and ID directory remain global', async () => {
  const { gzipSync } = await import('node:zlib');
  const { verifyPackage } = await import('./package-verify');
  const db = await catalogDb(tmp(), cleanup);
  const dir = await testPackage(tmp(), { games: { 'demo-game': packageRows(), inactive: [] } });
  await writeFile(join(dir, 'inactive.jsonl.gz'), gzipSync('{"bad":"schema"}\n'));
  await resignTestPackage(dir);
  await expect(importPackage(db, dir, opts())).resolves.toMatchObject({ games: ['demo-game'] });
  await expect(verifyPackage(dir, testKeys)).rejects.toThrow();
  await expect(importPackage(db, dir, { ...opts(), games: [] })).rejects.toThrow();
  const fresh = await catalogDb(tmp(), cleanup);
  await appendFile(join(dir, 'inactive.jsonl.gz'), 'bad hash');
  await expect(importPackage(fresh, dir, opts())).rejects.toMatchObject({ code: 'CHECKSUM_INVALID' });
  await resignTestPackage(dir);
  await writeFile(join(dir, 'ids.jsonl.gz'), gzipSync('{"bad":"directory"}\n')); await resignTestPackage(dir);
  await expect(importPackage(fresh, dir, opts())).rejects.toThrow();
});

test('set entries keep the previous handling of licensed fields that have no set column', async () => {
  const db = await catalogDb(tmp(), cleanup); const rows = packageRows();
  rows[0].fields.number = { value: '1', origin: 'demo-source' };
  rows[0].fields.variants = { value: ['normal'], origin: 'demo-source' };
  await expect(importPackage(db, await testPackage(tmp(), { rows }), opts())).resolves.toMatchObject({ games: ['demo-game'] });
  expect(db.select().from(catalogSet).get()?.fieldOrigin).toMatchObject({ number: 'demo-source', variants: 'demo-source' });
});
test('package cards are searchable by English and German name', async () => {
  const db = await catalogDb(tmp(), cleanup); const rows = packageRows();
  rows[1].fields.nameDe = { value: 'Überraschung', origin: 'demo-source' };
  await importPackage(db, await testPackage(tmp(), { rows }), opts());
  const search = db.select({ nameSearch: catalogItem.nameSearch }).from(catalogItem).get()!.nameSearch;
  expect(search).toContain('synthetic card'); expect(search).toContain('uberraschung');
  // Derselbe Weg wie die globale Suche: der deutsche Name findet den Katalogtreffer.
  const ctx = { userId: 'synthetic', role: 'user' as const, db };
  for (const query of ['Überraschung', 'Synthetic Card']) expect((await searchCatalogAndOwn(ctx, { gameId: 'demo-game', query, kind: 'card' })).map(h => h.id), query).toEqual([CARD_ID]);
});

test('a nonempty package directory without a manifest is damaged, while an absent package is skipped', async () => {
  const db = await catalogDb(tmp(), cleanup); const dir = tmp();
  expect(await importPackage(db, join(dir, 'absent'), opts())).toEqual({ skipped: 'no-package' });
  expect(await importPackage(db, dir, opts())).toEqual({ skipped: 'no-package' });
  await writeFile(join(dir, '.gitkeep'), '');
  expect(await importPackage(db, dir, opts())).toEqual({ skipped: 'no-package' });
  await writeFile(join(dir, 'index.json'), '{}');
  await expect(importPackage(db, dir, opts())).rejects.toMatchObject({ code: 'PACKAGE_INVALID', damaged: true });
});
