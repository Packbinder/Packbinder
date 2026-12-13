import { afterEach, expect, test, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { magic } from './loader';
import { startTestRuntime } from '../../../tests/helpers/auth';
import { lastRun } from '../../../src/core/jobs/scheduler';
import { syncGame } from '../../../src/core/catalog/sync';
import * as fetcher from '../../../src/core/catalog/fetch';
import * as worker from '../../../src/core/catalog/worker-client';
import responses from './fixtures/responses.json';
import { checkContract } from '../../../tests/contract/check-contract';
import { collect, moduleContext } from '../../../tests/helpers/module-context';
import { applyBatch, createApplyRun } from '../../../src/core/catalog/apply';
import { catalogDb } from '../../../tests/helpers/catalog';
import { catalogGame, catalogItem, catalogSetImport } from '../../../src/core/db/schema/catalog';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.restoreAllMocks());
const listUrl = 'https://mtgjson.com/api/v5/SetList.json';
const setUrl = 'https://mtgjson.com/api/v5/KHM.json';
function fixture() {
  const data = structuredClone(responses);
  // The recorder preserves source totals; the fixture has four distinct prints per set.
  data[listUrl].data = data[listUrl].data.filter(s => s.code !== 'PLST');
  return data;
}
test.each(['CON', 'con', 'PRN', 'AUX', 'NUL', 'COM1', 'COM2', 'COM3', 'COM4', 'COM5', 'COM6', 'COM7', 'COM8', 'COM9', 'LPT1', 'LPT2', 'LPT3', 'LPT4', 'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9'])('reserved set %s loads its suffixed file and keeps the original set key', async code => {
  const c = moduleContext({
    [listUrl]: { data: [{ code, name: 'Synthetic reserved set', type: 'expansion', totalSetSize: 1 }] },
    [`https://mtgjson.com/api/v5/${code}_.json`]: { data: {
      cards: [{ uuid: 'Synthetic-card', number: '1', name: 'Synthetic card', finishes: ['nonfoil'] }],
      sealedProduct: [],
    } },
  });
  const rows = await collect(magic, c.ctx);
  expect(c.calls).toEqual([listUrl, `https://mtgjson.com/api/v5/${code}_.json`]);
  expect(rows).toEqual([
    expect.objectContaining({ type: 'set', code, keys: [{ source: 'mtgjson', externalId: code }] }),
    expect.objectContaining({ type: 'card', setKey: { source: 'mtgjson', externalId: code } }),
    { type: 'set-complete', setKey: { source: 'mtgjson', externalId: code } },
  ]);
});
test('Magic recorded contract: token/online exclusion, front prints, DE name, sealed category and origin', async () => {
  expect(await checkContract(magic, moduleContext(fixture()).ctx)).toEqual([]);
  const c = moduleContext(fixture()); const rows = await collect(magic, c.ctx);
  expect(rows.filter(r => r.type === 'set').map(s => s.code)).toEqual(['KHM', 'NEO']);
  expect(rows.filter(r => r.type === 'card')).toHaveLength(8);
  const front = rows.find(r => r.type === 'card');
  expect(front).toMatchObject({ nameDe: expect.any(String), sourceKeys: expect.arrayContaining([{ source: 'mtgjson', externalId: responses[setUrl].data.cards[0].uuid }]) });
  const sealed = rows.filter(r => r.type === 'sealed'); expect(sealed).toHaveLength(4);
  expect(sealed[0]).toMatchObject({ setKey: { source: 'mtgjson', externalId: 'KHM' }, origin: { category: 'packbinder', nameEn: 'mtgjson' } });
  expect(c.logs.map(l => JSON.parse(l)).filter(l => l.excludedSets)).toHaveLength(2);
});
test('variant prices select a separate foil product; etched uses foil field; all keys identify the print', async () => {
  const data = fixture(); const card = data[setUrl].data.cards[0];
  card.identifiers = { mcmId: '900000001', ...{ mcmIdFoil: '900000002' } }; card.finishes = ['nonfoil', 'foil', 'etched'];
  const row = (await collect(magic, moduleContext(data).ctx)).find(r => r.type === 'card')!;
  expect(row).toMatchObject({ variants: ['nonfoil', 'foil', 'etched'], sourceKeys: expect.arrayContaining([{ source: 'cardmarket', externalId: '900000001' }, { source: 'cardmarket', externalId: '900000002' }]) });
  if (row.type !== 'card') throw Error('card');
  expect(row.priceKeys).toEqual([
    { variant: 'nonfoil', source: 'cardmarket', externalId: '900000001', field: 'trend' },
    { variant: 'foil', source: 'cardmarket', externalId: '900000002', field: 'trend-foil' },
    { variant: 'etched', source: 'cardmarket', externalId: '900000002', field: 'trend-foil' },
  ]);
});
test('all sides other than a are skipped, unknown finish is invalid, valid rows continue', async () => {
  const data = fixture(); const cards = data[setUrl].data.cards;
  cards.push(...['c', 'd', 'e'].map(side => ({ ...cards[0], uuid: `Synthetic-${side}`, side })));
  cards[2].finishes = ['unknown-finish'];
  const c = moduleContext(data); const rows = await collect(magic, c.ctx);
  expect(rows.filter(r => r.type === 'card')).toHaveLength(7);
  expect(c.logs.map(l => JSON.parse(l)).filter(l => l.invalid)).toEqual([{ invalid: { source: 'mtgjson', externalId: cards[2].uuid, reason: 'schema' } }]);
});
test('recent unchanged sets avoid files; partial or changed counts reload; refresh detects equal-count corrections', async () => {
  const fresh = moduleContext(fixture());
  fresh.ctx.known.setState = async key => ({ status: 'complete', itemCount: key.externalId === 'KHM' ? 407 : 515, detailHash: 'old', detailsAt: 'now' });
  await collect(magic, fresh.ctx);
  expect(fresh.calls).toEqual([listUrl]);
  for (const state of [{ status: 'partial' as const, itemCount: 407 }, { status: 'complete' as const, itemCount: 0 }]) {
    const c = moduleContext(fixture()); c.ctx.known.setState = async () => ({ ...state, detailHash: 'old', detailsAt: 'now' });
    await collect(magic, c.ctx); expect(c.calls).toContain(setUrl);
  }
  const data = fixture(); data[setUrl].data.cards[0].rarity = 'Synthetic corrected rarity';
  const refresh = moduleContext(data); refresh.ctx.known = { ...fresh.ctx.known, setsToRefresh: async () => [{ source: 'mtgjson', externalId: 'KHM' }] };
  const rows = await collect(magic, refresh.ctx);
  expect(rows.find(r => r.type === 'card')).toMatchObject({ rarity: 'Synthetic corrected rarity' });
  expect(rows.find(r => r.type === 'set' && r.code === 'KHM')).toMatchObject({ itemCount: 407, detailHash: 'cb3507c94c3d98f7f9feb47ca62edfbbac46d70f7f233722cd0c7425d64fca9d' });
});
test('missing sealed Cardmarket IDs and categories are counted and never guessed', async () => {
  const data = fixture(); const sealed = data[setUrl].data.sealedProduct;
  delete (sealed[0].identifiers as { mcmId?: string }).mcmId;
  const list = data['https://downloads.s3.cardmarket.com/productCatalog/productList/products_nonsingles_1.json'].products;
  list.find(p => String(p.idProduct) === sealed[1].identifiers.mcmId)!.categoryName = 'Magic Lot';
  const c = moduleContext(data); const rows = await collect(magic, c.ctx);
  expect(rows.filter(r => r.type === 'sealed')).toHaveLength(2);
  expect(c.logs.map(l => JSON.parse(l)).filter(l => l.invalid)).toEqual([]);
  expect(c.logs.map(l => JSON.parse(l)).filter(l => l.skippedNoKey)).toEqual([{ skippedNoKey: 1 }]);
  expect(c.logs.map(l => JSON.parse(l)).filter(l => l.skippedCategory)).toHaveLength(1);
});
test('abort after the first print leaves a partial set; restart completes without duplicating it', async () => {
  const db = await catalogDb(tmp(), cleanup); db.insert(catalogGame).values({ id: 'magic', kind: 'full', enabled: true, updatedAt: 'now' }).run();
  let run = createApplyRun(magic, { now: new Date() }); const controller = new AbortController(); const c = moduleContext(fixture()); c.ctx.signal = controller.signal;
  await expect(async () => {
    for await (const row of magic.load(c.ctx)) { applyBatch(db, run, [row]); if (row.type === 'card') controller.abort(); }
  }).rejects.toThrow();
  expect(db.select().from(catalogSetImport).get()?.status).toBe('partial');
  const first = db.select().from(catalogItem).get()!;
  run = createApplyRun(magic, { now: new Date() });
  const restart = moduleContext(fixture()); restart.ctx.known.setState = async () => ({ status: 'partial', itemCount: 407, detailHash: null, detailsAt: null });
  for await (const row of magic.load(restart.ctx)) applyBatch(db, run, [row]);
  expect(db.select().from(catalogSetImport).all().every(s => s.status === 'complete')).toBe(true);
  expect(db.select().from(catalogItem).where(eq(catalogItem.id, first.id)).get()?.id).toBe(first.id);
  expect(db.select().from(catalogItem).where(eq(catalogItem.kind, 'card')).all()).toHaveLength(8);
});

test('sealed prices use cardmarket / idProduct / trend', async () => {
  const rows = await collect(magic, moduleContext(fixture()).ctx);
  const sealed = rows.find(r => r.type === 'sealed')!;
  expect(sealed).toMatchObject({ priceKeys: [{ source: 'cardmarket', externalId: responses[setUrl].data.sealedProduct[0].identifiers.mcmId, field: 'trend' }] });
});
test('sealed without mcmId is skipped as noKey, including the persisted job result, with no invalid record', async () => {
  const data: Record<string, unknown> = fixture();
  const set = data[setUrl] as typeof responses[typeof setUrl];
  delete (set.data.sealedProduct[0].identifiers as { mcmId?: string }).mcmId;
  const dir = tmp(); const rt = await startTestRuntime({ dir, cleanup, env: { CATALOG_UPDATE: 'false' } });
  rt.db.update(catalogGame).set({ enabled: true }).where(eq(catalogGame.id, 'magic')).run();
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = String(input); if (!(url in data)) throw Error(`Unexpected URL: ${url}`);
    return Response.json(data[url]);
  }) as typeof fetch;
  vi.spyOn(worker, 'runSyncInWorker').mockImplementation((gameId, signal) => syncGame({ dataDir: dir, gameId, signal, version: 'test', fetchImpl }));
  const expected = { result: { skipped: { noKey: 1, invalid: 0 }, invalidRecords: [] } };
  expect(await rt.scheduler.runNow('catalog-sync', { gameId: 'magic' })).toMatchObject({ status: 'ok', ...expected });
  expect(JSON.parse((await lastRun(rt.db, 'catalog-sync'))!.message!)).toMatchObject(expected);
  expect(rt.db.select().from(catalogItem).where(eq(catalogItem.kind, 'sealed')).all()).toHaveLength(3);
});

test('unavailable set detail leaves a partial set, loads later sets and is retried on the next run', async () => {
  const create = fetcher.createSourceFetcher;
  vi.spyOn(fetcher, 'createSourceFetcher').mockImplementation(opts => create({ ...opts, retryDelaysMs: [0, 0, 0, 0] }));
  const data = fixture() as Record<string, unknown>;
  let unavailable = true;
  const dir = tmp(); const rt = await startTestRuntime({ dir, cleanup, env: { CATALOG_UPDATE: 'false' } });
  const options = { dataDir: dir, gameId: 'magic', version: 'test', signal: new AbortController().signal, fetchImpl: (async input => {
    const url = String(input);
    if (unavailable && url === setUrl) return new Response(null, { status: 503 });
    if (!(url in data)) throw new Error(`Unexpected URL: ${url}`);
    return Response.json(data[url]);
  }) as typeof fetch };
  expect(await syncGame(options)).toMatchObject({ skipped: { unavailable: 1 }, unavailableRecords: [{ source: 'mtgjson', externalId: 'KHM', reason: 'server' }], setsCompleted: 1 });
  expect(rt.db.select().from(catalogSetImport).all().map(s => s.status)).toEqual(['partial', 'complete']);
  unavailable = false;
  expect(await syncGame(options)).toMatchObject({ skipped: { unavailable: 0 }, setsCompleted: 2 });
  expect(rt.db.select().from(catalogSetImport).all().every(s => s.status === 'complete')).toBe(true);
}, 15_000);

test('TCGplayer IDs from MTGJSON become tcgcsv keys productId:subTypeName; etched uses its own product; sealed only Normal', async () => {
  const data = fixture() as unknown as Record<string, { data: { cards: Record<string, unknown>[]; sealedProduct: Record<string, unknown>[] } }>;
  // Explicitly synthetic TCGplayer IDs (recorded fixtures carry none).
  const card = data[setUrl].data.cards.find(c => !c.side || c.side === 'a')!;
  Object.assign(card, { finishes: ['nonfoil', 'foil', 'etched'], identifiers: { ...(card.identifiers as object), tcgplayerProductId: '900001', tcgplayerEtchedProductId: '900002' } });
  const sealed = data[setUrl].data.sealedProduct[0]; sealed.identifiers = { ...(sealed.identifiers as object), tcgplayerProductId: '900003' };
  const noId = data[setUrl].data.cards.filter(c => !c.side || c.side === 'a')[1];
  const rows = await collect(magic, moduleContext(data).ctx);
  const cards = rows.filter(r => r.type === 'card'); const products = rows.filter(r => r.type === 'sealed');
  const keyed = cards.find(c => c.sourceKeys.some(k => k.externalId === card.uuid))!;
  expect(keyed.priceKeys.filter(k => k.source === 'tcgcsv')).toEqual([
    { variant: 'nonfoil', source: 'tcgcsv', field: 'marketPrice', externalId: '900001:Normal' },
    { variant: 'foil', source: 'tcgcsv', field: 'marketPrice', externalId: '900001:Foil' },
    { variant: 'etched', source: 'tcgcsv', field: 'marketPrice', externalId: '900002:Foil' },
  ]);
  expect(keyed.origin).toMatchObject({ priceKeys: 'packbinder', tcgplayerIds: 'mtgjson' });
  expect(cards.find(c => c.sourceKeys.some(k => k.externalId === noId.uuid))!.priceKeys.some(k => k.source === 'tcgcsv')).toBe(false);
  expect(products.find(p => p.keys.some(k => k.externalId === sealed.uuid))?.priceKeys).toContainEqual({ source: 'tcgcsv', field: 'marketPrice', externalId: '900003:Normal' });
  expect(await checkContract(magic, moduleContext(data).ctx)).toEqual([]);
});

// Spec Bilder B1b: der Loader übernimmt `identifiers.scryfallId` als Bildverweis; eine ungültige ID wird keiner.
test('Scryfall ID from MTGJSON identifiers becomes the card image reference', async () => {
  const data = fixture(); const cards = (data[setUrl] as unknown as { data: { cards: { identifiers?: Record<string, unknown> }[] } }).data.cards;
  cards[0].identifiers = { ...cards[0].identifiers, scryfallId: '0000579f-7b35-4ed3-b44c-db2a538066fe' };
  cards[1].identifiers = { ...cards[1].identifiers, scryfallId: '../../etc/passwd' };
  const rows = (await collect(magic, moduleContext(data).ctx)).filter(r => r.type === 'card' && r.setKey.externalId === 'KHM');
  expect(rows[0]).toMatchObject({ imageRef: '0000579f-7b35-4ed3-b44c-db2a538066fe', origin: { imageRef: 'mtgjson' } });
  expect(rows[1].type === 'card' && rows[1].imageRef).toBeFalsy();
  expect(rows[1].type === 'card' && rows[1].origin.imageRef).toBeUndefined();
});
