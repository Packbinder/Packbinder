import { expect, test } from 'vitest';
import { gameManifestSchema } from '../../src/core/modules/game-manifest';
import { catalogRecordSchema } from '../../src/core/catalog/records';
import { checkGameKnowledge } from '../gates/game-agnostic-rules';
const neutralManifest = { id: 'demo-game', kind: 'full', names: { de: 'Demo', en: 'Demo' }, languages: ['en'], variants: [{ id: 'plain', names: { de: 'Normal', en: 'Plain' } }],
  sources: { 'demo-source': {}, 'demo-alt': {} }, primarySource: 'demo-source', priceKeys: { plain: [{source:'demo-source',field:'trend'},{source:'demo-source',field:'avg30'}] }, sealedPriceKeys: [{source:'demo-source',field:'trend'}], sealedCategories: {source:'demo-source',map:{Box:'box_collection'}} };
test('source-neutral manifest and records support multiple source and price keys without a shared source', () => {
  expect(gameManifestSchema.safeParse(neutralManifest).success).toBe(true);
  expect(catalogRecordSchema.safeParse({type:'set',keys:[{source:'demo-source',externalId:'s'},{source:'demo-alt',externalId:'s-alt'}],code:'s',nameEn:'Synthetic Set',origin:{code:'demo-source',nameEn:'demo-source',keys:'demo-source'}}).success).toBe(true);
  expect(catalogRecordSchema.safeParse({type:'sealed',nameEn:'Synthetic Box',keys:[{source:'demo-source',externalId:'box'}],category:{source:'demo-source',value:'Box'},priceKeys:[{source:'demo-source',externalId:'box',field:'trend'}],origin:{nameEn:'demo-source',keys:'demo-source',category:'packbinder',priceKeys:'packbinder'}}).success).toBe(true);
});
test('source IDs are forbidden inside the core, including shared sources', () => {
  expect(checkGameKnowledge("const source = 'cardmarket';", [{manifest:{id:'pokemon',sources:{cardmarket:{},tcgdex:{}},variants:[]}}] as never)).toEqual(['cardmarket']);
});

import { afterEach, vi } from 'vitest';
import { foreignModule, foreignRecords } from './fixtures/ok-foreign-source';
import { fullModule } from './fixtures/ok-full';
import { syncGame } from '../../src/core/catalog/sync';
import { catalogDb } from '../helpers/catalog';
import { useCleanup, useTmpDir } from '../helpers/tmp';
import { catalogItem, catalogSetKey, catalogPriceKey, catalogCandidate, catalogSourceKey } from '../../src/core/db/schema/catalog';
import { applyBatch, createApplyRun } from '../../src/core/catalog/apply';
const tmp=useTmpDir(); const cleanup=useCleanup();
afterEach(()=>vi.restoreAllMocks());
const run=()=>createApplyRun(foreignModule,{now:new Date()});
test('fictional source completes a real sync with multi-key sets, cards and sealed prices in EUR',async()=>{
  const dir=tmp(); const db=await catalogDb(dir,cleanup);
  vi.stubEnv('PACKBINDER_TEST_MODULES','1'); cleanup(()=>vi.unstubAllEnvs());
  vi.spyOn(fullModule,'load').mockImplementation(foreignModule.load);
  const old=fullModule.manifest; fullModule.manifest=foreignModule.manifest; cleanup(()=>{fullModule.manifest=old;});
  const result=await syncGame({dataDir:dir,gameId:'demo-game',version:'test',signal:new AbortController().signal,fetchImpl:(async()=>Response.json(foreignRecords)) as typeof fetch});
  expect(result.items.inserted).toBe(2); expect(result.candidates.created).toBe(0); expect(result.setsCompleted).toBe(1);
  expect(db.select().from(catalogSetKey).all()).toHaveLength(3);
  expect(db.select().from(catalogItem).all()).toEqual(expect.arrayContaining([expect.objectContaining({kind:'sealed',category:'box_collection'})]));
  expect(db.select().from(catalogPriceKey).all()).toEqual(expect.arrayContaining([expect.objectContaining({variant:'',source:'demo-source',externalId:'box',field:'trend'})]));
});
test('partial refresh keeps absent source keys and prices by variant/source/field; supplied combination replaces only itself',async()=>{
  const db=await catalogDb(tmp(),cleanup); const rows=foreignRecords.map(r=>catalogRecordSchema.parse(r));
  applyBatch(db,run(),rows);
  const r=rows[1]; if(r.type!=='card') throw Error('fixture');
  const key=r.sourceKeys.filter(k=>k.source==='demo-source');
  applyBatch(db,run(),[{...r,sourceKeys:key,priceKeys:[{variant:'plain',source:'demo-source',externalId:'new-trend',field:'trend'}]}]);
  expect(db.select().from(catalogSourceKey).all()).toEqual(expect.arrayContaining([expect.objectContaining({source:'demo-alt',externalId:'card-alt'})]));
  expect(db.select().from(catalogPriceKey).all()).toEqual(expect.arrayContaining([expect.objectContaining({field:'avg30',externalId:'card'}),expect.objectContaining({field:'trend',externalId:'new-trend'})]));
  applyBatch(db,run(),[{...r,priceKeys:[{variant:'plain',source:'demo-source',externalId:'new-average',field:'avg30'}]}]);
  expect(db.select().from(catalogPriceKey).all().filter(k=>k.variant==='plain')).toEqual(expect.arrayContaining([expect.objectContaining({field:'avg30',externalId:'new-average'}),expect.objectContaining({field:'trend',externalId:'new-trend'})]));
  expect(db.select().from(catalogCandidate).all()).toHaveLength(0);
});

import { sourceModuleSchema } from '../../src/core/modules/source-module';
import { sourceModules } from '../../src/core/modules/sources';
import { checkContract } from './check-contract';
import { fixtureContext } from './fixtures/ok-full';
test('source rights and manifest price references are validated, and every supplied field carries an origin',async()=>{
  const source=sourceModules().find(s=>s.id==='demo-source')!;
  expect(source.capabilities.prices.fields.trend.currency).toBe('EUR'); expect(source.currency).toBe('EUR');
  expect(sourceModuleSchema.safeParse({...source,packageFields:['unknown']}).success).toBe(false);
  expect(sourceModuleSchema.safeParse({...source,id:'packbinder'}).success).toBe(false);
  expect(sourceModuleSchema.safeParse({...source,id:'imported'}).success).toBe(false);
  expect(gameManifestSchema.safeParse({...neutralManifest,priceKeys:{plain:[{source:'missing',field:'trend'}]}}).success).toBe(false);
  expect(gameManifestSchema.safeParse({...neutralManifest,sources:{packbinder:{}}}).success).toBe(false);
  expect(await checkContract({...foreignModule,async *load(){for(const row of foreignRecords) yield row;}},fixtureContext())).toEqual([]);
  const rows=structuredClone(foreignRecords); delete (rows[0].origin as Record<string,unknown>).code;
  expect(await checkContract({...foreignModule,async *load(){for(const row of rows) yield row;}},fixtureContext())).toContain('origin missing: code');
});

test.each(['setKey','category','priceKeys'])('contract rejects a source origin for own field %s',async field=>{
  const record={type:'sealed',nameEn:'Synthetic Box',setKey:{source:'demo-source',externalId:'set'},keys:[{source:'cardmarket',externalId:'box'}],category:{source:'cardmarket',value:'Box'},priceKeys:[],origin:{nameEn:'cardmarket',keys:'cardmarket',setKey:'packbinder',category:'packbinder',priceKeys:'packbinder',[field]:'cardmarket'}};
  const errors=await checkContract({...fullModule,async *load(){yield record;}},fixtureContext());
  expect(errors).toContain(`origin must be packbinder: ${field}`);
});

test('admission stores own origins on insert and refresh even when loaders omit or misattribute them',async()=>{
  const db=await catalogDb(tmp(),cleanup);
  const records=foreignRecords.map(r=>catalogRecordSchema.parse(r));
  const own={setKey:'packbinder',category:'packbinder',priceKeys:'packbinder'};
  const input=records.map(r=>'origin' in r && r.type!=='set'?{...r,origin:{...r.origin,setKey:'demo-source',category:'demo-source',priceKeys:'demo-source'}}:r);
  const original=structuredClone(input);
  applyBatch(db,run(),input);
  const before=db.select().from(catalogItem).all();
  expect(before).toHaveLength(2);
  for(const item of before) expect(item.fieldOrigin).toMatchObject({...own,nameEn:'demo-source',keys:'demo-source'});
  expect(input).toEqual(original);
  applyBatch(db,run(),records.map(r=>'origin' in r && r.type!=='set'?{...r,origin:Object.fromEntries(Object.entries(r.origin).filter(([key])=>!['setKey','category','priceKeys'].includes(key)))}:r));
  expect(db.select().from(catalogItem).all()).toEqual(before);
});

import { sources } from '../../modules/sources';
test('package fields respect the fixed source license boundaries from ADR 0001 and the plan', () => {
  expect(Object.fromEntries(sources.map(source => [source.id, source.packageFields]))).toEqual({
    cardmarket: ['nameEn', 'keys'],
    tcgdex: ['code', 'nameEn', 'nameDe', 'releaseDate', 'number', 'rarity', 'variants', 'keys', 'imageRef'],
    mtgjson: ['code', 'nameEn', 'nameDe', 'releaseDate', 'number', 'rarity', 'variants', 'keys', 'imageRef'],
    lorcanajson: ['keys'],
    netdeck: ['keys'],
    riotgallery: ['keys'],
    punkrecords: ['keys'],
    digimoncardio: ['keys'],
    ygoprodeck: ['keys'],
    tcgcsv: ['keys'],
  });
});
