import { eq } from 'drizzle-orm';
import { expect, test, vi } from 'vitest';
import { catalogDb, moduleFixture, setRecord, card } from '../../../tests/helpers/catalog';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { startTestRuntime } from '../../../tests/helpers/auth';
import { applyBatch, createApplyRun } from './apply';
import { catalogAlias, catalogCandidate, catalogGame, catalogItem, catalogPackageKey, catalogPackageRevocation, catalogSet, catalogSetAlias, catalogSourceKey } from '../db/schema/catalog';
import { getItem, getSet, resolveCatalogId } from './read';
const tmp=useTmpDir(); const cleanup=useCleanup(); const packageId='01ARZ3NDEKTSV4RRFFQ69G5FAV'; const otherId='01ARZ3NDEKTSV4RRFFQ69G5FAW';
const run=()=>createApplyRun(moduleFixture,{now:new Date()});
for(const status of ['active','former'] as const) test(`new set and object use ${status} package keys`,async()=>{
  const db=await catalogDb(tmp(),cleanup);
  db.insert(catalogPackageKey).values([{keyspace:'set',source:'demo-source',externalId:'set',packageId,status,gameId:'demo-game',version:'1'}, {keyspace:'item',source:'demo-source',externalId:'card',packageId:otherId,status,gameId:'demo-game',version:'1'}]).run();
  applyBatch(db,run(),[setRecord,card()]);
  expect(db.select().from(catalogSet).get()?.id).toBe(packageId); expect(db.select().from(catalogItem).get()?.id).toBe(otherId);
});
test('revoked pair is ignored, while a different wrong_id does not revoke the current pair',async()=>{
  const db=await catalogDb(tmp(),cleanup);
  db.insert(catalogPackageKey).values({keyspace:'item',source:'demo-source',externalId:'card',packageId,status:'active',gameId:'demo-game',version:'1'}).run();
  db.insert(catalogPackageRevocation).values({keyspace:'item',source:'demo-source',externalId:'card',wrongId:packageId,gameId:'demo-game',version:'2'}).run();
  applyBatch(db,run(),[setRecord,card()]); expect(db.select().from(catalogItem).get()?.id).toMatch(/^l_/);
  const other=card({number:'2',sourceKeys:[{source:'demo-source',externalId:'second'}],priceKeys:[]});
  db.insert(catalogPackageKey).values({keyspace:'item',source:'demo-source',externalId:'second',packageId:otherId,status:'former',gameId:'demo-game',version:'3'}).run();
  db.insert(catalogPackageRevocation).values({keyspace:'item',source:'demo-source',externalId:'second',wrongId:packageId,gameId:'demo-game',version:'2'}).run();
  applyBatch(db,run(),[other]); expect(db.select().from(catalogItem).where(eq(catalogItem.numberKey,'2')).get()?.id).toBe(otherId);
});
test('a revoked primary key never aborts the batch and stays on card and sealed',async()=>{
  const db=await catalogDb(tmp(),cleanup);
  const sealed={type:'sealed' as const,nameEn:'Synthetic Box',keys:[{source:'demo-source',externalId:'box'}],category:{source:'cardmarket',value:'Box'},priceKeys:[],origin:{nameEn:'demo-source'}};
  applyBatch(db,run(),[setRecord,card(),sealed]);const items=db.select().from(catalogItem).all();
  db.insert(catalogPackageRevocation).values(items.map(i=>({keyspace:'item' as const,source:'demo-source',externalId:i.kind==='card'?'card':'box',wrongId:i.id,gameId:'demo-game',version:'2'}))).run();
  expect(()=>applyBatch(db,run(),[card({nameEn:'Renamed'}),{...sealed,nameEn:'Renamed Box'}])).not.toThrow();
  expect(db.select().from(catalogItem).all().map(i=>i.nameEn).sort()).toEqual(['Renamed','Renamed Box']);
  expect(db.select().from(catalogSourceKey).where(eq(catalogSourceKey.source,'demo-source')).all().map(k=>k.externalId).sort()).toEqual(['box','card']);
});
test('occupied primary package IDs stay candidates while a secondary package assignment cannot block a free primary ID',async()=>{
  const db=await catalogDb(tmp(),cleanup); applyBatch(db,run(),[setRecord,card()]); const before=db.select().from(catalogItem).get()!;
  db.insert(catalogPackageKey).values({keyspace:'item',source:'demo-source',externalId:'second',packageId:before.id,status:'active',gameId:'demo-game',version:'1'}).run();
  applyBatch(db,run(),[card({number:'2',sourceKeys:[{source:'demo-source',externalId:'second'}],priceKeys:[]})]);
  expect(db.select().from(catalogCandidate).get()?.reason).toBe('Paket-ID belegt'); expect(db.select().from(catalogItem).all()).toEqual([before]);
  db.insert(catalogPackageKey).values([{keyspace:'item',source:'demo-source',externalId:'third',packageId,status:'active',gameId:'demo-game',version:'1'},{keyspace:'item',source:'cardmarket',externalId:'300',packageId:otherId,status:'active',gameId:'demo-game',version:'1'}]).run();
  const thirdRun=run(); applyBatch(db,thirdRun,[card({number:'3',sourceKeys:[{source:'demo-source',externalId:'third'},{source:'cardmarket',externalId:'300'}],priceKeys:[]})]);
  expect(db.select().from(catalogCandidate).all()).toHaveLength(1);
  expect(db.select().from(catalogItem).where(eq(catalogItem.id,before.id)).get()).toEqual(before);
  expect(db.select().from(catalogItem).where(eq(catalogItem.id,packageId)).get()?.number).toBe('3');
  expect(thirdRun.result().ambiguousKeys).toEqual([{source:'cardmarket',externalId:'300',ownerId:otherId,itemId:packageId}]);
  db.insert(catalogPackageKey).values([{keyspace:'item',source:'demo-source',externalId:'fourth-a',packageId,status:'active',gameId:'demo-game',version:'1'},{keyspace:'item',source:'demo-source',externalId:'fourth-b',packageId:otherId,status:'active',gameId:'demo-game',version:'1'}]).run();
  applyBatch(db,run(),[card({number:'4',sourceKeys:[{source:'demo-source',externalId:'fourth-a'},{source:'demo-source',externalId:'fourth-b'}],priceKeys:[]})]);
  expect(db.select().from(catalogCandidate).all()).toHaveLength(2);
  expect(db.select().from(catalogItem).all()).toHaveLength(2);
});
test('package IDs occupied by item or set aliases become candidates without changing their targets',async()=>{
  const db=await catalogDb(tmp(),cleanup); applyBatch(db,run(),[setRecord,card()]);
  const item=db.select().from(catalogItem).get()!; const set=db.select().from(catalogSet).get()!;
  db.insert(catalogAlias).values({oldId:packageId,newId:item.id,reason:'fixture',createdAt:'now'}).run();
  db.insert(catalogSetAlias).values({oldId:otherId,newId:set.id,reason:'fixture',createdAt:'now'}).run();
  db.insert(catalogPackageKey).values([{keyspace:'item',source:'demo-source',externalId:'second',packageId,status:'active',gameId:'demo-game',version:'1'},{keyspace:'set',source:'demo-source',externalId:'second-set',packageId:otherId,status:'active',gameId:'demo-game',version:'1'}]).run();
  if(setRecord.type!=='set') throw Error('fixture');
  applyBatch(db,run(),[card({number:'2',sourceKeys:[{source:'demo-source',externalId:'second'}],priceKeys:[]}),{...setRecord,code:'second-set',keys:[{source:'demo-source',externalId:'second-set'}]}]);
  expect(db.select().from(catalogCandidate).all().map(c=>c.reason)).toEqual(['Paket-ID belegt','Paket-ID belegt']);
  expect(db.select().from(catalogItem).all()).toEqual([item]); expect(db.select().from(catalogSet).all()).toEqual([set]);
  expect(db.select().from(catalogAlias).get()).toMatchObject({oldId:packageId,newId:item.id}); expect(db.select().from(catalogSetAlias).get()).toMatchObject({oldId:otherId,newId:set.id});
});
test('key switch needs a second-source or package proof, with no contradictory owner',async()=>{
  for(const proof of ['secondary','package','none','revoked','contradictory']) {
    const db=await catalogDb(tmp(),cleanup); applyBatch(db,run(),[setRecord,card()]);
    if(proof==='package'||proof==='revoked') db.update(catalogItem).set({id:packageId}).run();
    const before=db.select().from(catalogItem).get()!;
    if(proof==='package'||proof==='revoked') db.insert(catalogPackageKey).values({keyspace:'item',source:'demo-source',externalId:'new-key',packageId:before.id,status:'active',gameId:'demo-game',version:'1'}).run();
    if(proof==='revoked') db.insert(catalogPackageRevocation).values({keyspace:'item',source:'demo-source',externalId:'new-key',wrongId:before.id,gameId:'demo-game',version:'2'}).run();
    if(proof==='contradictory') applyBatch(db,run(),[card({number:'2',sourceKeys:[{source:'demo-source',externalId:'second'},{source:'cardmarket',externalId:'200'}],priceKeys:[]})]);
    const keys=[{source:'demo-source',externalId:'new-key'},...(proof==='secondary'?[{source:'cardmarket',externalId:'100'}]:proof==='contradictory'?[{source:'cardmarket',externalId:'200'}]:[])];
    applyBatch(db,run(),[card({nameEn:'Renamed',sourceKeys:keys,priceKeys:[]})]);
    if(['secondary','package'].includes(proof)) {
      expect(db.select().from(catalogItem).get()).toMatchObject({id:before.id,nameEn:'Renamed'});
      expect(db.select().from(catalogSourceKey).where(eq(catalogSourceKey.itemId,before.id)).all().map(k=>k.externalId)).toContain('new-key');
      expect(db.select().from(catalogSourceKey).where(eq(catalogSourceKey.itemId,before.id)).all().map(k=>k.externalId)).not.toContain('card');
      expect(db.select().from(catalogCandidate).all()).toHaveLength(0);
    } else {
      expect(db.select().from(catalogItem).where(eq(catalogItem.id,before.id)).get()).toEqual(before);
      expect(db.select().from(catalogCandidate).all()).toHaveLength(1);
    }
  }
});
test('slugs are identical across two fresh instances and contain no local IDs',async()=>{
  const slugs:string[][]=[];
  for(let n=0;n<2;n++) {
    const db=await catalogDb(tmp(),cleanup); applyBatch(db,run(),[setRecord,card(),{type:'sealed',nameEn:'Synthetic Box',category:{source:'cardmarket',value:'Box'},keys:[{source:'cardmarket',externalId:'box'}],priceKeys:[],origin:{}}]);
    slugs.push(db.select().from(catalogItem).all().map(i=>i.slug));
  }
  expect(slugs[0]).toEqual(['demo-game/demo-set/TG29','demo-game/products/synthetic-box']); expect(slugs[1]).toEqual(slugs[0]);
});
test('item/set reads and write resolver follow aliases, reject cycles and bound traversal to five hops',async()=>{
  vi.stubEnv('PACKBINDER_TEST_MODULES','1'); cleanup(()=>vi.unstubAllEnvs());
  const rt=await startTestRuntime({dir:tmp(),cleanup,env:{CATALOG_UPDATE:'false'}}); const db=rt.db;
  db.update(catalogGame).set({enabled:true}).where(eq(catalogGame.id,'demo-game')).run(); applyBatch(db,run(),[setRecord,card()]);
  const item=db.select().from(catalogItem).get()!; const set=db.select().from(catalogSet).get()!;
  db.insert(catalogAlias).values({oldId:'old-item',newId:item.id,reason:'test',createdAt:'now'}).run();
  db.insert(catalogSetAlias).values({oldId:'old-set',newId:set.id,reason:'test',createdAt:'now'}).run();
  expect((await getItem('old-item'))?.id).toBe(item.id); expect((await getSet('old-set'))?.id).toBe(set.id);
  expect(await resolveCatalogId('old-item')).toBe(item.id); expect(await resolveCatalogId('old-set','set')).toBe(set.id);
  // Alias targets must exist. Synthetic rows allow testing chains and cycles without disabling FK checks.
  for(let n=0;n<6;n++) db.insert(catalogItem).values({...item,id:`hop-${n}`,number:String(n+10),numberKey:String(n+10)}).run();
  for(let n=0;n<6;n++) db.insert(catalogAlias).values({oldId:`hop-${n}`,newId:n===5?item.id:`hop-${n+1}`,reason:'chain',createdAt:'now'}).run();
  expect((await getItem('hop-1'))?.id).toBe(item.id); expect(await getItem('hop-0')).toBeNull();
  db.update(catalogAlias).set({newId:'hop-1'}).where(eq(catalogAlias.oldId,'hop-2')).run(); expect(await getItem('hop-1')).toBeNull();
  db.insert(catalogSetAlias).values({oldId:set.id,newId:set.id,reason:'cycle',createdAt:'now'}).run(); expect(await getSet('old-set')).toBeNull();
});
test('a rejected record cannot claim the identity against the next valid record in the same run',async()=>{
  const db=await catalogDb(tmp(),cleanup); const r=run();
  applyBatch(db,r,[setRecord,card({number:'1',sourceKeys:[{source:'demo-source',externalId:'invalid'}],priceKeys:[{variant:'plain',source:'cardmarket',externalId:'100',field:'unknown'}]}),card({number:'1',sourceKeys:[{source:'demo-source',externalId:'valid'}],priceKeys:[]})]);
  expect(r.result().items.inserted).toBe(1); expect(r.result().candidates.created).toBe(1);
});
