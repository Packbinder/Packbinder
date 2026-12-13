import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { eq } from 'drizzle-orm';
import { expect, test, vi } from 'vitest';
import { catalogDb } from '../../../tests/helpers/catalog';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { priceViews } from '../../../tests/helpers/price-file';
import { catalogGame, catalogItem, catalogPriceKey, catalogSourceKey, catalogSet } from '../../../src/core/db/schema/catalog';
import { openPriceFileRead, openPriceFileWrite } from '../../../src/core/db/prices/file';
import { priceArchiveMappings } from '../../../src/core/modules/price-archives';
import { runPriceArchiveCli } from '../../../src/core/pricing/archive-cli';
import { beginImport } from '../../../src/core/pricing/store/import';
import { markGlobalMigrated } from '../../../src/core/pricing/store/markers';
import { pptUsdMapper } from './price-archive';
import { loadIdMap } from './id-map';
vi.mock('./id-map', async importOriginal => {
  const actual = await importOriginal<typeof import('./id-map')>();
  const { fileURLToPath } = await import('node:url');
  return { ...actual, loadIdMap: () => actual.loadIdMap(fileURLToPath(new URL('./synthetic-id-map.jsonl.gz', import.meta.url))) };
});
const tmp = useTmpDir(); const cleanup = useCleanup();
const header = 'item_id,item_type,price,currency,source,price_type,variant,snapshot_date,recorded_at';
const row = (id: string, variant: string, day: string, price = '12.34', extra: { currency?: string; source?: string; type?: string; field?: string } = {}) =>
  `${id},${extra.type ?? 'catalog_card_usd'},${price},${extra.currency ?? 'USD'},${extra.source ?? 'ppt_usd'},${extra.field ?? 'fair'},${variant},${day} 06:00:00+00,${day} 06:00:01+00`;
async function setup() {
  const dir = tmp(); const db = await catalogDb(dir, cleanup);
  const cards = loadIdMap().cards; const uses = new Map<number, number>();
  for (const cm of cards.values()) uses.set(cm, (uses.get(cm) ?? 0) + 1);
  const [id, cm] = [...cards].find(([id, cm]) => id.startsWith('ex') && uses.get(cm) === 1)!;
  db.insert(catalogGame).values({ id: 'pokemon', kind: 'full', enabled: true, updatedAt: 'now' }).run();
  db.insert(catalogSet).values({ id: 'synthetic-set', gameId: 'pokemon', code: 'SYN', slug: 'syn', nameEn: 'Synthetic', fieldOrigin: {}, createdAt: 'now', updatedAt: 'now' }).run();
  db.insert(catalogItem).values({ setId: 'synthetic-set', number: '001', numberKey: '1', id: 'synthetic-card', gameId: 'pokemon', kind: 'card', nameEn: 'Synthetic', nameSearch: 'synthetic', slug: 'synthetic', variants: ['normal', 'reverse', 'holo'], fieldOrigin: {}, createdAt: 'now', updatedAt: 'now' }).run();
  db.insert(catalogSourceKey).values({ itemId: 'synthetic-card', source: 'cardmarket', externalId: String(cm) }).run();
  db.insert(catalogPriceKey).values(Object.entries({ normal: 'Normal', reverse: 'Reverse Holofoil', holo: 'Holofoil' }).map(([variant, sub]) => ({ itemId: 'synthetic-card', variant, source: 'tcgcsv', externalId: `900001:${sub}`, field: 'marketPrice' }))).run();
  markGlobalMigrated(db, new Date());
  const file = join(dir, 'archive.csv.gz');
  const write = (rows: string[]) => writeFileSync(file, gzipSync([header, ...rows].join('\n') + '\n'));
  const run = (...args: string[]) => runPriceArchiveCli(['--game', 'pokemon', '--source', 'tcgcsv', '--file', file, ...args], { DATA_DIR: dir, TZ: 'UTC' }, { now: new Date('2026-10-29T12:00:00Z') });
  return { db, dir, id, cm, write, run };
}

test('registered USD archive imports the three PPT variants into TCGCSV keys, respecting own runs and USD', async () => {
  expect(priceArchiveMappings().some(m => m.gameId === 'pokemon' && m.source === 'tcgcsv')).toBe(true);
  const { dir, id, write, run } = await setup();
  const file = openPriceFileWrite(join(dir, 'prices'), 'pokemon');
  const own = beginImport(file, { source: 'tcgcsv', currency: 'USD', scope: [{ externalId: '900001:Normal', field: 'marketPrice' }] });
  own.add('900001:Normal', { marketPrice: 77.77 }); own.commit({ day: '2026-10-28', now: new Date('2026-10-28T06:00Z'), dataCreatedAt: null }); file.close();
  write([row(id, 'normal', '2026-01-24'), row(id, 'reverse', '2026-01-24', '2.50'), row(id, 'holo', '2026-01-24', '30.01'),
    row(id, 'holo', '2026-01-25', '31.02'), row(id, 'normal', '2026-10-28', '99'), row(id, 'normal', '2026-01-24', '8', { currency: 'EUR' }),
    row(id, 'normal', '2026-01-24', '8', { source: 'cm_guide' }), row(id, 'normal', '2026-01-24', '8', { type: 'catalog_card' }),
    row(id, 'normal', '2026-01-24', '8', { field: 'low' }), row(id, 'firstEdition', '2026-01-24'), row('unmapped', 'normal', '2026-01-24')]);
  expect(await run('--dry-run')).toMatchObject({ code: 0, output: { status: 'dry-run', boundary: '2026-10-27', series: 3, points: 4 } });
  expect(await run()).toMatchObject({ code: 0, output: { status: 'imported', skipped: { currency: 1, 'other-source': 1, 'other-item-type': 1, 'other-price-type': 1, 'other-variant': 1, unmapped: 1, 'after-boundary': 1 } } });
  const read = priceViews(openPriceFileRead(join(dir, 'prices'), 'pokemon')!); cleanup(() => read.close());
  expect(read.prepare("SELECT external_id, field, currency, value_minor FROM v_value WHERE value_minor IS NOT NULL AND valid_from < '2026-10-28' ORDER BY external_id, value_minor").all()).toEqual([
    { external_id: '900001:Holofoil', field: 'marketPrice', currency: 'USD', value_minor: 3001 }, { external_id: '900001:Holofoil', field: 'marketPrice', currency: 'USD', value_minor: 3102 },
    { external_id: '900001:Normal', field: 'marketPrice', currency: 'USD', value_minor: 1234 }, { external_id: '900001:Reverse Holofoil', field: 'marketPrice', currency: 'USD', value_minor: 250 },
  ]);
  expect(read.prepare("SELECT value_minor FROM v_value WHERE external_id = '900001:Normal' AND valid_from = '2026-10-28'").get()).toEqual({ value_minor: 7777 });
  expect(read.prepare("SELECT status, archive FROM import_run WHERE source = 'tcgcsv' AND day = '2026-10-28'").get()).toEqual({ status: 'ok', archive: 0 });
  expect(read.prepare("SELECT to_day FROM v_coverage WHERE external_id = '900001:Normal' AND from_day = '2026-01-24'").get()).toEqual({ to_day: '2026-01-25' });
  expect((await run()).output.status).toBe('already-imported');
});

test('missing catalog keys and ambiguous TCGplayer keys are counted instead of guessed', async () => {
  const { db, id, write, run } = await setup();
  db.insert(catalogItem).values({ setId: 'synthetic-set', numberKey: '2', id: 'duplicate-card', gameId: 'pokemon', kind: 'card', nameEn: 'Synthetic duplicate', nameSearch: 'synthetic duplicate', slug: 'duplicate', fieldOrigin: {}, createdAt: 'now', updatedAt: 'now' }).run();
  db.insert(catalogPriceKey).values({ itemId: 'duplicate-card', variant: 'normal', source: 'tcgcsv', externalId: '900001:Normal', field: 'marketPrice' }).run();
  db.delete(catalogPriceKey).where(eq(catalogPriceKey.variant, 'holo')).run();
  write([row(id, 'normal', '2026-01-24'), row(id, 'holo', '2026-01-24'), row('missing', 'normal', '2026-01-24')]);
  expect(await run()).toMatchObject({ code: 1, output: { status: 'empty', skipped: { 'ambiguous-id': 1, unmapped: 2 } } });
});

test('TCG-17: the command checks the catalog number of the Cardmarket hit against the PKMN number', async () => {
  const { db, id, write, run } = await setup();
  db.update(catalogItem).set({ number: '212' }).where(eq(catalogItem.id, 'synthetic-card')).run();
  write([row(id, 'normal', '2026-01-24')]);
  expect(await run()).toMatchObject({ code: 1, output: { status: 'empty', skipped: { 'number-mismatch': 1 } } });
});


test('legacy ambiguities are rejected and repeated rows resolve a key only once', () => {
  const ids = { cards: new Map([['synthetic-1', 900001], ['synthetic-2', 900002], ['synthetic-3', 900002]]), products: new Map() };
  const lookup = vi.fn(() => ({ externalId: '900003:Normal', field: 'marketPrice' }));
  const map = pptUsdMapper(ids, lookup);
  const input = { itemId: 'synthetic-1', itemType: 'catalog_card_usd', source: 'ppt_usd', priceType: 'fair', variant: 'normal', price: 12.34, currency: 'USD' };
  for (let i = 0; i < 100; i++) expect(map(input)).toEqual({ externalId: '900003:Normal', field: 'marketPrice', group: 'normal' });
  expect(lookup).toHaveBeenCalledTimes(1);
  expect(map({ ...input, itemId: 'synthetic-2' })).toEqual({ skip: 'ambiguous-id' });
  expect(lookup).toHaveBeenCalledTimes(1);
});

test.each(['base1', 'basep', 'base6', 'gym1', 'gym2', 'neo1', 'neo4', 'ecard1', 'ecard3', 'si1', 'bp'])('WotC set %s is counted and skipped before resolving a USD price key', set => {
  const id = `${set}-1`; const lookup = vi.fn(() => ({ externalId: '900001:Normal', field: 'marketPrice' }));
  const map = pptUsdMapper({ cards: new Map([[id, 900001]]), products: new Map() }, lookup);
  for (const variant of ['normal', 'reverse', 'holo']) expect(map({ itemId: id, itemType: 'catalog_card_usd', source: 'ppt_usd', priceType: 'fair', variant, price: 1, currency: 'USD' })).toEqual({ skip: 'wotc-set' });
  expect(lookup).not.toHaveBeenCalled();
});
test('sealed PPT history uses only the approved PPT row IDs and verifies the target key', async () => {
  const { pptUsdMapper } = await import('./price-archive');
  const ids = {cards:new Map(),products:new Map()};
  const pair = {cm:1,tcgplayer:99,via:'both' as const,pptRows:[7]};
  const mapper = pptUsdMapper(ids, key => key.variant === '' ? {externalId:'99:Normal',field:'marketPrice'} : {skip:'unmapped'}, undefined, [pair]);
  const row = {itemId:'7',itemType:'catalog',source:'ppt_usd',priceType:'ppt_history',variant:null,currency:'USD',price:12};
  expect(mapper(row)).toEqual({externalId:'99:Normal',field:'marketPrice',group:'sealed'});
  expect(mapper({...row,itemId:'8'})).toEqual({skip:'unmapped-sealed'});
  expect(mapper({...row,variant:'normal'})).toEqual({skip:'other-variant'});
});
test('sealed lookup accepts only empty variant, rejects missing and shared keys', async () => {
  const {db} = await setup();
  const {archivePriceKeyLookup} = await import('../../../src/core/userdata/instance/pricing');
  db.insert(catalogItem).values({id:'synthetic-box',gameId:'pokemon',kind:'sealed',nameEn:'Synthetic box',nameSearch:'synthetic box',slug:'box',fieldOrigin:{},createdAt:'now',updatedAt:'now'}).run();
  db.insert(catalogSourceKey).values({itemId:'synthetic-box',source:'cardmarket',externalId:'100'}).run();
  db.insert(catalogPriceKey).values({itemId:'synthetic-box',variant:'',source:'tcgcsv',externalId:'99:Normal',field:'marketPrice'}).run();
  const lookup = archivePriceKeyLookup(db,'pokemon','tcgcsv');
  const key = {source:'cardmarket',externalId:'100',variant:'',field:'marketPrice'};
  expect(lookup(key)).toEqual({externalId:'99:Normal',field:'marketPrice'});
  expect(lookup({...key,variant:'normal'})).toEqual({skip:'unmapped'});
  expect(lookup({...key,externalId:'101'})).toEqual({skip:'unmapped'});
  db.insert(catalogPriceKey).values({itemId:'synthetic-card',variant:'normal',source:'tcgcsv',externalId:'99:Normal',field:'marketPrice'}).onConflictDoUpdate({target:[catalogPriceKey.itemId,catalogPriceKey.variant,catalogPriceKey.source,catalogPriceKey.field],set:{externalId:'99:Normal'}}).run();
  expect(lookup(key)).toEqual({skip:'ambiguous-id'});
});
