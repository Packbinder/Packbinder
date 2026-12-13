import {expect,test} from 'vitest';
import {yugioh as registeredYugioh,resolvePrints,type Card,type Single} from './loader';
import {checkContract} from '../../../tests/contract/check-contract';
import {moduleContext,collect} from '../../../tests/helpers/module-context';
const p=(code:string,rarity='Ultra Rare',rc='(UR)')=>({set_name:'Synthetic Set',set_code:code,set_rarity:rarity,set_rarity_code:rc});
const cards:Card[]=[{id:'1',name:'Synthetic A',card_sets:[p('X-001')],image:'1'},{id:'2',name:'Synthetic B',card_sets:[p('X-002'),p('X-002','Secret Rare','(ScR)')],image:'2'}];
const confirmed=new Map([['100',{name:'Synthetic Set',setName:'Synthetic Set',prefix:'X',via:'price' as const}]]);
const singles:Single[]=[{idProduct:'10',idExpansion:'100',name:'Synthetic A'},{idProduct:'11',idExpansion:'100',name:'Synthetic B'},{idProduct:'12',idExpansion:'100',name:'Synthetic B'}];
test('unique, mapped, exclusion, stale and explicit manual open',()=>{
 const r=resolvePrints(singles,cards,[],new Map(),confirmed,()=>{});
 expect(r.get('10')?.print?.set_code).toBe('X-001');expect(r.get('11')?.print).toBeUndefined();
 const mapping=new Map([['11',{idProduct:'11',setCode:'X-002',rarity:'Ultra Rare',rarityCode:'(UR)',via:'manual' as const}]]);
 const mapped=resolvePrints(singles,cards,[],mapping,confirmed,()=>{});
 expect(mapped.get('11')?.print?.set_rarity).toBe('Ultra Rare');expect(mapped.get('12')?.print?.set_rarity).toBe('Secret Rare');
 mapping.set('11',{...mapping.get('11')!,setCode:'missing'});const logs:string[]=[];
 expect(resolvePrints(singles,cards,[],mapping,confirmed,s=>logs.push(s)).get('11')?.print).toBeUndefined();expect(logs.join()).toContain('staleMapping');
 const blocked=new Map([['10',{idProduct:'10',setCode:null,via:'manual' as const}]]);
 expect(resolvePrints(singles,cards,[],blocked,confirmed,()=>{}).get('10')?.print).toBeUndefined();
});
test('loader contract and all products survive open matching; collisions use rarity code',async()=>{
 const data={
 'https://db.ygoprodeck.com/api/v7/cardinfo.php':{data:cards.map(c=>({...c,card_images:[{id:c.image}]}))},
 'https://db.ygoprodeck.com/api/v7/cardsets.php':[],
 'https://downloads.s3.cardmarket.com/productCatalog/productList/products_singles_3.json':{products:singles},
 'https://downloads.s3.cardmarket.com/productCatalog/productList/products_nonsingles_3.json':{products:[{idProduct:20,idExpansion:100,name:'Synthetic Booster',categoryName:'Yugioh Booster'},{idProduct:21,name:'Synthetic Lot',categoryName:'Yugioh Lot'}]},
 };
 expect(await checkContract(yugioh,moduleContext(data).ctx)).toEqual([]);
 const rows=await collect(yugioh,moduleContext(data).ctx);const cs=rows.filter(r=>r.type==='card');
 expect(cs).toHaveLength(3);expect(cs.map(c=>c.number)).toEqual(['X-001','CM11','CM12']);
 expect(cs[1].rarity).toBe('? Secret Rare / Ultra Rare');expect(cs[0].imageRef).toBe('1');
 expect(rows.filter(r=>r.type==='sealed')).toHaveLength(1);
});

import {vi} from 'vitest';
import {createYugioh,type Mapping} from './loader';
const yugioh=createYugioh({mappings:new Map(),expansions:confirmed});
import {catalogDb} from '../../../tests/helpers/catalog';
import {useTmpDir,useCleanup} from '../../../tests/helpers/tmp';
import {catalogGame,catalogItem,catalogCandidate,catalogSourceKey} from '../../../src/core/db/schema/catalog';
import {syncGame} from '../../../src/core/catalog/sync';
import {applyPackageMappings} from '../../../src/core/catalog/package-import';
const tmp=useTmpDir();const cleanup=useCleanup();
test('syncGame keeps identity on resolution and corrects swapped prints in two runs with revocation',async()=>{
 const dir=tmp();const db=await catalogDb(dir,cleanup);db.insert(catalogGame).values({id:'yugioh',kind:'full',enabled:true,updatedAt:'now'}).run();
 const ps=singles.slice(1);const data:Record<string,unknown>={
 'https://db.ygoprodeck.com/api/v7/cardinfo.php':{data:cards.map(c=>({...c,card_images:[{id:c.image}]}))},
 'https://db.ygoprodeck.com/api/v7/cardsets.php':[],
 'https://downloads.s3.cardmarket.com/productCatalog/productList/products_singles_3.json':{products:ps},
 'https://downloads.s3.cardmarket.com/productCatalog/productList/products_nonsingles_3.json':{products:[]}};
 const spy=vi.spyOn(registeredYugioh,'load');cleanup(()=>spy.mockRestore());
 const run=async(ms:Map<string,Mapping>)=>{spy.mockImplementation(createYugioh({mappings:ms,expansions:confirmed}).load);return syncGame({dataDir:dir,gameId:'yugioh',version:'test',signal:new AbortController().signal,fetchImpl:async url=>{if(!(String(url) in data))throw Error('Unexpected URL');return Response.json(data[String(url)]);},sleep:async()=>{},batchSleep:async()=>{}});};
 await run(new Map());const before=db.select().from(catalogItem).all();expect(before.map(c=>c.number).sort()).toEqual(['CM11','CM12']);
 const mappings=new Map<string,Mapping>([['11',{idProduct:'11',setCode:'X-002',rarity:'Ultra Rare',rarityCode:'(UR)',via:'manual'}],['12',{idProduct:'12',setCode:'X-002',rarity:'Secret Rare',rarityCode:'(ScR)',via:'manual'}]]);
 await run(mappings);expect(db.select().from(catalogItem).all().map(c=>c.id).sort()).toEqual(before.map(c=>c.id).sort());
 expect(db.select().from(catalogItem).all().map(c=>c.number).sort()).toEqual(['X-002·ScR','X-002·UR']);
 const old=db.select().from(catalogSourceKey).all().filter(k=>k.source==='ygoprodeck');
 applyPackageMappings(db,{gameId:'yugioh',version:'20261114.1',entries:[],revocations:old.map(k=>({keyspace:'item',source:k.source,externalId:k.externalId,wrongId:k.itemId}))});
 await run(new Map(ps.map(p=>[p.idProduct,{idProduct:p.idProduct,setCode:null,via:'manual'}])));
 const swapped=new Map<string,Mapping>([['11',{...mappings.get('12')!,idProduct:'11'}],['12',{...mappings.get('11')!,idProduct:'12'}]]);
 await run(swapped);
 expect(db.select().from(catalogCandidate).all()).toEqual([]);
 const keys=db.select().from(catalogSourceKey).all();
 for(const k of old)expect(keys.find(n=>n.source===k.source&&n.externalId===k.externalId)?.itemId).not.toBe(k.itemId);
});
test('two open groups, unknown expansion, all sealed categories and stable hashes',async()=>{
 const products=[...singles,{idProduct:'13',idExpansion:'100',name:'Synthetic B'},{idProduct:'14',idExpansion:'100',name:'Synthetic C'},{idProduct:'15',idExpansion:'100',name:'Synthetic C'},{idProduct:'16',idExpansion:'999',name:'Synthetic Unknown'}];
 const data={
 'https://db.ygoprodeck.com/api/v7/cardinfo.php':{data:cards.map(c=>({...c,card_images:[{id:c.image}]}))},
 'https://db.ygoprodeck.com/api/v7/cardsets.php':[],
 'https://downloads.s3.cardmarket.com/productCatalog/productList/products_singles_3.json':{products},
 'https://downloads.s3.cardmarket.com/productCatalog/productList/products_nonsingles_3.json':{products:['Yugioh Booster','Yugioh Display','Yugioh Structure Deck','Yugioh Starter Deck','Yugioh Special Edition','Yugioh Promo Products','Yugioh Collector Tins','Yugioh Lot','Yugioh Event Tickets'].map((categoryName,i)=>({idProduct:100+i,idExpansion:100,name:'Synthetic Product',categoryName}))},
 };
 const rows=await collect(yugioh,moduleContext(data).ctx);const cs=rows.filter(r=>r.type==='card');
 expect(new Set(cs.map(c=>c.number)).size).toBe(products.length);
 expect(cs.find(c=>c.number==='CM16')?.rarity).toBe('?');
 expect(rows.filter(r=>r.type==='sealed')).toHaveLength(7);expect(rows.filter(r=>r.type==='sealed').every(r=>r.setKey?.externalId==='100')).toBe(true);
 const sets=rows.filter(r=>r.type==='set');expect(sets.find(s=>s.code==='CM999')?.nameEn).toBe('Cardmarket 999');
 const ctx=moduleContext(data).ctx;ctx.known.setState=async k=>{const s=sets.find(s=>s.keys[0].externalId===k.externalId)!;return {status:'complete',detailHash:s.detailHash!,itemCount:s.itemCount!,detailsAt:'now'};};
 expect((await collect(yugioh,ctx)).filter(r=>r.type==='card')).toHaveLength(0);
 ctx.known.setsToRefresh=async()=>[sets[0].keys[0]];
 expect((await collect(yugioh,ctx)).some(r=>r.type==='card')).toBe(true);
 const abort=moduleContext(data);const controller=new AbortController();controller.abort();abort.ctx.signal=controller.signal;
 await expect(collect(yugioh,abort.ctx)).rejects.toThrow();expect(abort.calls).toEqual([]);
});

import fixtureResponses from './fixtures/responses.json';
import fixtureRecording from './fixtures/recording.json';
test('recorded fixture covers unique, mapped, open, exclusion and unknown expansion cases',async()=>{
 const recording=fixtureRecording as unknown as {categories:string[];expansion:string;mappings:Mapping[];cases:Record<string,string[]>};
 expect(recording.cases).toBeDefined();
 const data=structuredClone(fixtureResponses);
 for(const p of data['https://downloads.s3.cardmarket.com/productCatalog/productList/products_nonsingles_3.json'].products)p.categoryName=recording.categories[Number(p.categoryName.split(' ').at(-1))];
 // The recording joins prints of several real sets; one set shares the prefix its expansion decision confirms.
 const toSet=(code:string)=>code.replace(/^[^-]+-/,'X-');
 for(const c of data['https://db.ygoprodeck.com/api/v7/cardinfo.php'].data)for(const q of c.card_sets)q.set_code=toSet(q.set_code);
 const fixtureGame=createYugioh({mappings:new Map(recording.mappings.map(m=>[m.idProduct,{...m,setCode:m.setCode&&toSet(m.setCode)}])),expansions:new Map([[recording.expansion,{name:'Synthetic Set',setName:'Synthetic Set',prefix:'X',via:'price'}]])});
 expect(await checkContract(fixtureGame,moduleContext(data).ctx)).toEqual([]);
 const rows=await collect(fixtureGame,moduleContext(data).ctx);const cards=rows.filter(r=>r.type==='card');
 const item=(id:string)=>cards.find(c=>c.sourceKeys.some(k=>k.source==='cardmarket'&&k.externalId===id))!;
 for(const id of recording.cases.unique)expect(item(id).rarity?.startsWith('?')).toBe(false);
 for(const id of recording.cases.mapped)expect(item(id).number).toContain('·');
 for(const id of recording.cases.open)expect(item(id).rarity?.startsWith('?')).toBe(true);
 for(const id of recording.cases.exclusion)expect(item(id).rarity?.startsWith('?')).toBe(false);
 for(const id of recording.cases.unknown)expect(item(id).number).toBe('CM'+id);
 expect(new Set(cards.map(c=>c.setKey.externalId+'|'+c.number)).size).toBe(cards.length);
});

test('90 percent runner-up blocks a misleading regional set even when the best has more names',()=>{
 const ps=Array.from({length:10},(_,i)=>({idProduct:String(i),idExpansion:'1',name:'Synthetic '+i}));
 const cs=ps.map((s,i)=>({id:String(i),name:s.name,card_sets:[p('BEST-'+i),...(i<9?[{...p('OTHER-'+i),set_name:'Regional Set'}]:[])]}));
 const result=resolvePrints(ps,cs,[],new Map(),new Map(),()=>{});
 expect([...result.values()].every(r=>!r.print)).toBe(true);
});
test('static price expansion overrides heuristic and blocks stale automatic prints; missing set stays open',()=>{
 const ps=[{idProduct:'720684',idExpansion:'4863',name:'Synthetic A'},{idProduct:'583818',idExpansion:'4445',name:'Synthetic B'}];
 const cs=[{id:'1',name:'Synthetic A',card_sets:[{...p('DR2-EN149'),set_name:'Dark Revelation Volume 2'},{...p('EE2-JP149'),set_name:'Expert Edition Volume 2'}]},
 {id:'2',name:'Synthetic B',card_sets:[{...p('SDP-034'),set_name:'Starter Deck Pegasus'}]}];
 const expansions=new Map([['4863',{name:'Expert Edition Volume 2',setName:'Expert Edition Volume 2',prefix:'EE2',via:'price' as const}],['4445',{name:'Starter Deck: Pegasus (BIP)',setName:null,prefix:'BIP',via:'price' as const}]]);
 const mappings=new Map<string,Mapping>([['720684',{idProduct:'720684',setCode:'DR2-EN149',rarity:'Ultra Rare',via:'price'}]]);
 const result=resolvePrints(ps,cs,[],mappings,expansions,()=>{});
 expect(result.get('720684')?.print?.set_code).toBe('EE2-JP149');
 expect(result.get('583818')?.print).toBeUndefined();expect(result.get('583818')?.candidates).toEqual([]);
});
test('supplemental print key is emitted only for exactly one Cardmarket owner',async()=>{
 const ps=[{idProduct:'1',idExpansion:'10',name:'Synthetic A'},{idProduct:'2',idExpansion:'20',name:'Synthetic A'}];
 const data={
 'https://db.ygoprodeck.com/api/v7/cardinfo.php':{data:[{...cards[0],card_images:[]}]},
 'https://db.ygoprodeck.com/api/v7/cardsets.php':[],
 'https://downloads.s3.cardmarket.com/productCatalog/productList/products_singles_3.json':{products:ps},
 'https://downloads.s3.cardmarket.com/productCatalog/productList/products_nonsingles_3.json':{products:[]}};
 const duplicateGame=createYugioh({mappings:new Map(),expansions:new Map(['10','20'].map(id=>[id,{name:'Synthetic Set',setName:'Synthetic Set',prefix:'X',via:'price'}]))});
 const rows=(await collect(duplicateGame,moduleContext(data).ctx)).filter(r=>r.type==='card');
 expect(rows.map(c=>c.number)).toEqual(['X-001','X-001']);expect(rows).toHaveLength(2);expect(rows.every(c=>c.sourceKeys.length===1&&c.sourceKeys[0].source==='cardmarket')).toBe(true);
 expect(rows.map(c=>c.priceKeys[0].externalId)).toEqual(['1','2']);
});

test('unconfirmed heuristic and legacy name-only expansion cannot restore an automatic print',()=>{
 const ms=new Map<string,Mapping>([['10',{idProduct:'10',setCode:'X-001',rarity:'Ultra Rare',via:'price'}]]);
 for(const expansions of [new Map(),new Map([['100','Synthetic Set']])]){
 expect(resolvePrints(singles,cards,[],ms,expansions,()=>{}).get('10')?.print).toBeUndefined();
 }
});
test('sealed regional veto also protects the loader against stale confirmed mappings',async()=>{
 const data={
 'https://db.ygoprodeck.com/api/v7/cardinfo.php':{data:cards.map(c=>({...c,card_images:[]}))},
 'https://db.ygoprodeck.com/api/v7/cardsets.php':[],
 'https://downloads.s3.cardmarket.com/productCatalog/productList/products_singles_3.json':{products:singles.slice(0,1)},
 'https://downloads.s3.cardmarket.com/productCatalog/productList/products_nonsingles_3.json':{products:[{idProduct:20,idExpansion:100,name:'Synthetic Japanese Deck',categoryName:'Yugioh Structure Deck'}]}};
 const game=createYugioh({mappings:new Map([['10',{idProduct:'10',setCode:'X-001',rarity:'Ultra Rare',via:'manual'}]]),expansions:new Map([['100',{name:'Synthetic Set',setName:'Synthetic Set',prefix:'X',via:'price'}]])});
 const rows=await collect(game,moduleContext(data).ctx);const card=rows.find(r=>r.type==='card')!;
 expect(card.number).toBe('CM10');expect(card.rarity).toBe('?');expect(card.priceKeys[0].externalId).toBe('10');
 expect(rows.some(r=>r.type==='sealed')).toBe(true);
});

test.each(['New','','Unknown','Synthetic Future Rarity','2'])('unrecognized cardinfo rarity %s remains open without price evidence',rarity=>{
 const ps=singles.slice(0,1);const cs=[{...cards[0],card_sets:[{...cards[0].card_sets[0],set_rarity:rarity}]}];
 expect(resolvePrints(ps,cs,[],new Map(),confirmed,()=>{}).get('10')?.print).toBeUndefined();
});
test('a static price rarity survives stale placeholder metadata and keeps the printing identity',()=>{
 const cs=[{...cards[0],card_sets:[{...cards[0].card_sets[0],set_rarity:'New'}]}];
 const ms=new Map<string,Mapping>([['10',{idProduct:'10',setCode:'X-001',rarity:'New',priceRarity:'Ultra Rare',via:'price'}]]);
 const r=resolvePrints(singles.slice(0,1),cs,[],ms,confirmed,()=>{}).get('10')!;
 expect(r.print?.set_code).toBe('X-001');expect(r.rarity).toBe('Ultra Rare');
});
test.each([
 ['253178','1355','Frozen Fitzgerald','Duelist Pack Collection Tin 2011','DPC5','DPCT-EN005','Secret Rare'],
 ['750980','5420',"Queen's Knight",'2-Player Starter Set','STAS','STAX-EN001','Common'],
 ['607537','4397','Dark Magician','Battle of Chaos','BACH','25TH-EN001','Ultra Rare'],
])('rule 1 never emits a print whose prefix contradicts the expansion decision (%s)',(id,exp,name,set,decided,code,rarity)=>{
 const cs=[{id:'1',name,card_sets:[{...p(code,rarity),set_name:set}]}];const ps=[{idProduct:id,idExpansion:exp,name}];
 const expansions=new Map([[exp,{name:set,setName:set,prefix:decided,via:'price' as const}]]);
 for(const ms of [new Map<string,Mapping>(),new Map<string,Mapping>([[id,{idProduct:id,setCode:null,priceRarity:rarity,via:'price'}]])]){
 const r=resolvePrints(ps,cs,[],ms,expansions,()=>{}).get(id)!;expect(r.print).toBeUndefined();expect(r.rule).toBe(3);
 }
 const fitting=new Map([[exp,{name:set,setName:set,prefix:code.replace(/-.*/,''),via:'price' as const}]]);
 expect(resolvePrints(ps,cs,[],new Map(),fitting,()=>{}).get(id)?.print?.set_code).toBe(code);
});
test('rule 2 checks the decision prefix of the last print',()=>{
 const cs=[{id:'1',name:'Synthetic',card_sets:[p('X-001'),p('Y-001','Secret Rare','(ScR)')]}];
 const ps=[{idProduct:'1',idExpansion:'100',name:'Synthetic'},{idProduct:'2',idExpansion:'100',name:'Synthetic'}];
 const ms=new Map<string,Mapping>([['1',{idProduct:'1',setCode:'X-001',rarity:'Ultra Rare',via:'price'}]]);
 expect(resolvePrints(ps,cs,[],ms,confirmed,()=>{}).get('2')?.print).toBeUndefined();
 const both=[{...cs[0],card_sets:[p('X-001'),p('X-001','Secret Rare','(ScR)')]}];
 expect(resolvePrints(ps,both,[],ms,confirmed,()=>{}).get('2')).toMatchObject({rule:2,print:{set_rarity:'Secret Rare'}});
});
test('a price row without a print stays open: neither rule 1 nor rule 2 takes it',()=>{
 const open=(id:string):Mapping=>({idProduct:id,setCode:null,via:'price'});
 expect(resolvePrints(singles.slice(0,1),cards,[],new Map([['10',open('10')]]),confirmed,()=>{}).get('10')?.print).toBeUndefined();
 const ms=new Map<string,Mapping>([['11',{idProduct:'11',setCode:'X-002',rarity:'Ultra Rare',via:'price'}],['12',{...open('12'),priceRarity:'Secret Rare'}]]);
 const r=resolvePrints(singles,cards,[],ms,confirmed,()=>{});
 expect(r.get('11')?.print?.set_rarity).toBe('Ultra Rare');expect(r.get('12')?.print).toBeUndefined();expect(r.get('12')?.rarity).toBe('Secret Rare');
});
