import { expect, test } from 'vitest';
import { cyberpunk, matchSingles, pageUrl } from './loader';
import responses from './fixtures/responses.json';
import recording from './fixtures/recording.json';
import { checkContract } from '../../../tests/contract/check-contract';
import { collect, moduleContext } from '../../../tests/helpers/module-context';
import { readNamedSingles, readSingles } from '../../sources/cardmarket/product-list';
const sealedUrl='https://downloads.s3.cardmarket.com/productCatalog/productList/products_nonsingles_23.json';
const singleUrl='https://downloads.s3.cardmarket.com/productCatalog/productList/products_singles_23.json';
function fixture() {
  const d=structuredClone(responses);
  for(const p of d[sealedUrl].products)p.categoryName=recording.categories[Number(p.categoryName.split(' ').at(-1))];
  return d;
}
test('Cyberpunk contract: English prints, numbers, rarity, no images; sealed whitelist and set',async()=>{
 const rows=await collect(cyberpunk,moduleContext(fixture()).ctx);
 expect(await checkContract(cyberpunk,moduleContext(fixture()).ctx)).toEqual([]);
 const cards=rows.filter(r=>r.type==='card');
 expect(cards.length).toBeGreaterThan(2);
 expect(cards.every(c=>c.variants.join()==='normal'&&!c.imageRef)).toBe(true);
 expect(cards.some(c=>c.number.startsWith('β'))).toBe(true);
 expect(rows.filter(r=>r.type==='set').every(s=>!s.code.endsWith('-fr'))).toBe(true);
 const sealed=rows.filter(r=>r.type==='sealed');
 expect(sealed.some(s=>s.setKey?.externalId==='welcometonightcityretail')).toBe(true);
 expect(sealed.every(s=>s.category.value!=='CPK Set')).toBe(true);
});
test('pagination truncation and invalid cards/prints never complete sets; malformed page fails',async()=>{
 const data=fixture(); const last=pageUrl(60) as keyof typeof data;
 const broken={...data,[last]:{items:[],total:61}};
 const {ctx,logs}=moduleContext(broken);
 expect((await collect(cyberpunk,ctx)).some(r=>r.type==='set-complete')).toBe(false);
 expect(logs.some(l=>l.includes('partial'))).toBe(true);
 await expect(collect(cyberpunk,moduleContext({...data,[pageUrl(0)]:{items:[]}}).ctx)).rejects.toThrow();
 const bad=structuredClone(data); const first=pageUrl(0) as keyof typeof bad;
 (bad[first] as {items:unknown[]}).items.push({id:'bad'}, {id:'broken',name:'Synthetic',printings:[{id:'bad'}]});
 const c=moduleContext(bad);const rows=await collect(cyberpunk,c.ctx);
 expect(c.logs.some(l=>l.includes('invalid'))).toBe(true);
 expect(rows.some(r=>r.type==='set-complete')).toBe(false);
});
const print=(id:string,number:string,code='welcometonightcityretail',name='Synthetic Card')=>({id,collector_number:number,set:{code,name:'Synthetic Set'},rarity:'Synthetic Rare',language:'en' as const,name});
const product=(id:string,name='Synthetic Card',exp='6761')=>({idProduct:id,name,idExpansion:exp});
test('matching: normalized names, numeric Iconic pairs, Retail/Beta separation and diagnostics',()=>{
 const c=moduleContext({});const ps=[print('a','2'),print('b','141'),print('c','β2','welcometonightcitybeta')];
 expect([...matchSingles(ps,[product('20'),product('3'),product('4','Synthetic Card','6714')],c.ctx,{})]).toEqual([['a','3'],['b','20'],['c','4']]);
 matchSingles(ps,[product('1','Absent'),product('2','Synthetic Card','99999')],c.ctx,{});
 expect(c.logs.join()).toContain('unmatched');expect(c.logs.join()).toContain('unmappedExpansion');
 expect(matchSingles(ps,[product('3')],c.ctx,{}).size).toBe(0);
 expect(matchSingles([print('n','1','welcometonightcityretail','Synthetic — Card')],[product('9','Synthetic - Card')],c.ctx,{}).get('n')).toBe('9');
});
test('overrides before matching: null, moved key, unknown and duplicated targets, duplicate products',()=>{
 const ps=[print('a','1'),print('b','2')];const products=[product('1'),product('2')];const c=moduleContext({});
 expect([...matchSingles(ps,products,c.ctx,{'1':null})]).toEqual([]);
 expect([...matchSingles(ps,products,c.ctx,{'1':'b','2':'a'})]).toEqual([['b','1'],['a','2']]);
 expect(matchSingles(ps,products,c.ctx,{'1':'unknown'}).size).toBe(2);
 expect(matchSingles(ps,products,c.ctx,{'1':'a','2':'a'}).size).toBe(2);
 expect(matchSingles([ps[0]],[product('1'),product('1')],c.ctx,{}).size).toBe(0);
 expect(c.logs.join()).toContain('invalidOverride');
});
test('readNamedSingles preserves name, legacy readSingles remains unchanged',async()=>{
 const c=moduleContext({[singleUrl]:{products:[{idProduct:1,idExpansion:6761,name:'Synthetic'}, {idProduct:2,idExpansion:6761}]}});
 expect(await readNamedSingles(c.ctx,23)).toEqual([{idProduct:'1',idExpansion:'6761',name:'Synthetic'}]);
 expect(await readSingles(c.ctx,23)).toHaveLength(2);
});
test('aborted load makes no requests',async()=>{
 const c=moduleContext(fixture());const a=new AbortController();a.abort();
 await expect(collect(cyberpunk,{...c.ctx,signal:a.signal})).rejects.toThrow();
 expect(c.calls).toEqual([]);
});

import { catalogDb } from '../../../tests/helpers/catalog';
import { useTmpDir, useCleanup } from '../../../tests/helpers/tmp';
import { applyBatch, createApplyRun } from '../../../src/core/catalog/apply';
import { catalogGame, catalogItem, catalogSourceKey, catalogPriceKey, catalogPackageRevocation } from '../../../src/core/db/schema/catalog';
import { applyPackageMappings } from '../../../src/core/catalog/package-import';
const tmp=useTmpDir();const cleanup=useCleanup();
test('complete snapshot and unchanged hash skip cards; refresh reloads a set',async()=>{
 const d=fixture();const a=d[pageUrl(0) as keyof typeof d] as {items:unknown[];total:number};
 const b=d[pageUrl(60) as keyof typeof d] as {items:unknown[];total:number};
 a.items.push(...b.items);a.total=a.items.length;
 const rows=await collect(cyberpunk,moduleContext(d).ctx);const sets=rows.filter(r=>r.type==='set');
 expect(rows.filter(r=>r.type==='set-complete')).toHaveLength(sets.length);
 const c=moduleContext(d);
 c.ctx.known.setState=async key=>{const set=sets.find(s=>s.keys[0].externalId===key.externalId)!;return {status:'complete',itemCount:set.itemCount!,detailHash:set.detailHash!,detailsAt:'now'};};
 expect((await collect(cyberpunk,c.ctx)).filter(r=>r.type==='card')).toEqual([]);
 c.ctx.known.setsToRefresh=async()=>[sets[0].keys[0]];
 expect((await collect(cyberpunk,c.ctx)).some(r=>r.type==='card')).toBe(true);
});
test('stored source and price keys survive omission; register revocation guards a conflicting reassignment',async()=>{
 const db=await catalogDb(tmp(),cleanup);db.insert(catalogGame).values({id:'cyberpunk',kind:'full',enabled:true,updatedAt:'now'}).run();
 const rows=await collect(cyberpunk,moduleContext(fixture()).ctx);applyBatch(db,createApplyRun(cyberpunk,{now:new Date()}),rows);
 const cards=rows.filter(r=>r.type==='card').filter(r=>r.priceKeys.length);
 expect(cards.length).toBeGreaterThan(1);
 const old=cards[0];const cm=old.sourceKeys.find(k=>k.source==='cardmarket')!;
 const item=db.select().from(catalogSourceKey).all().find(k=>k.source==='netdeck'&&k.externalId===old.sourceKeys[0].externalId)!;
 applyBatch(db,createApplyRun(cyberpunk,{now:new Date()}),[{...old,sourceKeys:old.sourceKeys.filter(k=>k.source!=='cardmarket'),priceKeys:[]}]);
 expect(db.select().from(catalogPriceKey).all().some(k=>k.itemId===item.itemId&&k.externalId===cm.externalId)).toBe(true);
 applyPackageMappings(db,{gameId:'cyberpunk',version:'20261114.1',entries:[],revocations:[{keyspace:'item',source:'cardmarket',externalId:cm.externalId,wrongId:item.itemId}]});
 expect(db.select().from(catalogPackageRevocation).all()).toHaveLength(1);
 // Revocation prevents falsely merging identities; it does not itself erase legacy keys.
 const other=cards.find(c=>c.sourceKeys[0].externalId!==old.sourceKeys[0].externalId)!;
 const run=createApplyRun(cyberpunk,{now:new Date()});
 applyBatch(db,run,[{...other,sourceKeys:[other.sourceKeys[0],cm],priceKeys:[{variant:'normal',...cm,field:'trend'}]}]);
 expect(db.select().from(catalogSourceKey).all().find(k=>k.source==='cardmarket'&&k.externalId===cm.externalId)?.itemId).toBe(item.itemId);
 expect(db.select().from(catalogItem).all().length).toBeGreaterThan(1);
});
