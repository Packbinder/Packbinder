import {expect,test} from 'vitest';
import {matchPrices,createRequester} from './build';
import {useTmpDir} from '../../../../tests/helpers/tmp';
const tmp=useTmpDir();
const print={set_name:'Synthetic Set',set_code:'X-001',set_rarity:'Rare',set_rarity_code:'(R)'};
const hit={set_name:'Synthetic Set',set_code:'X-',set_rarity:'Rare',set_price:'1.25',set_url:'https://www.cardmarket.com/en/YuGiOh/Products/Singles/Synthetic/Card'};
test('cent exact prices over three days, ambiguity, and full print identity',()=>{
 const products=[{idProduct:'1',idExpansion:'10',name:'Synthetic'},{idProduct:'2',idExpansion:'10',name:'Synthetic'}];
 const guides=[new Map([['1',125],['2',200]]),new Map([['1',300],['2',400]]),new Map([['1',550],['2',660]])];
 expect(matchPrices(products,[print],[hit],guides).matches.get('1')?.set_code).toBe('X-001');
 expect(matchPrices(products,[print],[{...hit,set_price:'5.50'}],guides).matches.get('1')?.set_code).toBe('X-001');
 expect(matchPrices(products,[print],[hit],[new Map([['1',125],['2',125]])]).review.length).toBeGreaterThan(0);
 expect(matchPrices(products,[print,{...print,set_code:'X-002'}],[hit],guides).review[0]?.reason).toBe('set-code-ambiguous');
 expect(matchPrices(products,[print],[hit,{...hit,set_price:'3.00',set_rarity:'Ultra Rare'}],guides).matches.size).toBe(0);
});
test('requester spaces starts, retries, caches by day, aborts on ban',async()=>{
 let now=0;const starts:number[]=[];let calls=0;
 const r=createRequester({work:tmp(),day:'2026-11-14',signal:new AbortController().signal,now:()=>now,sleep:async ms=>{now+=ms;},fetchImpl:async()=>{starts.push(now);calls++;return Response.json([]);}});
 await r.get('Synthetic A');await r.get('Synthetic A');await r.get('Synthetic B');
 expect(calls).toBe(2);expect(starts[1]-starts[0]).toBeGreaterThanOrEqual(1000);
 const banned=createRequester({work:tmp(),day:'2026-11-14',signal:new AbortController().signal,fetchImpl:async()=>new Response('blocked',{status:429})});
 await expect(banned.get('Synthetic')).rejects.toMatchObject({code:'SOURCE_BANNED',status:429});
});

import {buildMappings} from './build';
import type {Mapping} from '../loader';
test('group build preserves manual open, and records the last print by exclusion',()=>{
 const ps=[1,2,3].map(n=>({idProduct:String(n),idExpansion:'10',name:'Synthetic'}));
 const prints=[print,{...print,set_rarity:'Ultra Rare',set_rarity_code:'(UR)'},{...print,set_rarity:'Secret Rare',set_rarity_code:'(ScR)'}];
 const cards=[{id:'1',name:'Synthetic',card_sets:prints}];
 const mappings=new Map<string,Mapping>([['1',{idProduct:'1',setCode:'X-001',rarity:'Rare',rarityCode:'(R)',via:'manual'}]]);
 const result=buildMappings(ps,cards,[{set_name:print.set_name,set_code:'X'}],new Map([['2',{...hit,set_rarity:'Ultra Rare',set_price:'2.00'}]]),[new Map([['1',100],['2',200],['3',300]])],mappings).mappings;
 expect(mappings.get('1')?.via).toBe('manual');expect(result.get('2')?.via).toBe('price');expect(result.get('3')?.via).toBe('exclusion');
 const blocked=new Map<string,Mapping>([['1',{idProduct:'1',setCode:null,via:'manual'}]]);
 expect(buildMappings(ps,cards,[{set_name:print.set_name,set_code:'X'}],new Map([['1',hit]]),[new Map([['1',125]])],blocked).mappings.get('1')?.setCode).toBeNull();
});
test('live requests identify Packbinder and request JSON',async()=>{
 let headers=new Headers();
 const request=createRequester({work:tmp(),day:'2026-11-14',signal:new AbortController().signal,fetchImpl:async(_url,init)=>{headers=new Headers(init?.headers);return Response.json([]);}});
 await request.get('Synthetic');expect(headers.get('user-agent')).toBe('Packbinder/0.1.0 (+https://github.com/frankfurth/packbinder)');expect(headers.get('accept')).toBe('application/json');
});
test('zero and missing prices cannot prove a printing',()=>{
 const products=[{idProduct:'1',idExpansion:'10',name:'Synthetic'},{idProduct:'2',idExpansion:'10',name:'Synthetic'}];
 expect(matchPrices(products,[print],[{...hit,set_price:'0.00'}],[new Map([['1',0],['2',100]])]).matches.size).toBe(0);
});

import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
test('three failed attempts preserve a diagnosis outside the repository',async()=>{
 const work=tmp();let now=0;let calls=0;
 const request=createRequester({work,day:'2026-11-14',signal:new AbortController().signal,now:()=>now,sleep:async ms=>{now+=ms;},fetchImpl:async()=>{calls++;return new Response('',{status:400});}});
 await expect(request.get('Synthetic')).rejects.toThrow('HTTP 400');expect(calls).toBe(3);
 expect(JSON.parse(await readFile(join(work,'failure.json'),'utf8'))).toMatchObject({name:'Synthetic',status:400});
});
test('the endpoint false response means no print data and is cached for the day',async()=>{
 let calls=0;const work=tmp();
 const request=createRequester({work,day:'2026-11-14',signal:new AbortController().signal,sleep:async()=>{},fetchImpl:async()=>{calls++;return Response.json(false);}});
 await expect(request.get('Synthetic')).resolves.toEqual([]);await expect(request.get('Synthetic')).resolves.toEqual([]);expect(calls).toBe(1);
});
test('incomplete print metadata stays open without losing valid rows',async()=>{
 const request=createRequester({work:tmp(),day:'2026-11-14',signal:new AbortController().signal,sleep:async()=>{},fetchImpl:async()=>Response.json([hit,{...hit,set_rarity:null},{...hit,set_price:null},{...hit,set_code:null},{...hit,set_url:null}])});
 await expect(request.get('Synthetic')).resolves.toEqual([hit]);
});
test('a successful HTTP response is cached before schema validation and never fetched again that day',async()=>{
 let calls=0;
 const request=createRequester({work:tmp(),day:'2026-11-14',signal:new AbortController().signal,sleep:async()=>{},fetchImpl:async()=>{calls++;return Response.json({unexpected:true});}});
 await expect(request.get('Synthetic')).rejects.toThrow();expect(calls).toBe(1);
 await expect(request.get('Synthetic')).rejects.toThrow();expect(calls).toBe(1);
});

import {decideExpansions} from './build';
test('price majority selects exactly one prefix set and reports heuristic contradictions',()=>{
 const products=[{idProduct:'1',idExpansion:'10',name:'Synthetic'}];
 const cards=[{id:'1',name:'Synthetic',card_sets:[print]}];
 const sets=[{set_name:'Synthetic Set',set_code:'X'},{set_name:'Regional Set',set_code:'Y'}];
 const evidence=new Map([['1',{...hit,set_name:'Regional Set',set_code:'Y-'}]]);
 const r=decideExpansions(products,cards,sets,evidence);
 expect(r.expansions.get('10')).toMatchObject({name:'Regional Set',setName:null,prefix:'Y'});
 expect(r.review).toContainEqual({reason:'expansion-prefix-conflict',ids:['10']});
 expect(r.counts.contradictions).toBe(1);
 const ambiguous=decideExpansions(products,cards,[...sets,{set_name:'Other Regional Set',set_code:'Y'}],evidence);
 expect(ambiguous.expansions.get('10')?.setName).toBeNull();
 const tied=decideExpansions([...products,{idProduct:'2',idExpansion:'10',name:'Synthetic'}],cards,sets,new Map([...evidence,['2',hit]]));
 expect(tied.expansions.get('10')?.setName).toBeNull();
});

test('name overlap needs price confirmation in the same expansion and rejects any opposing product',()=>{
 const products=[{idProduct:'692177',idExpansion:'4674',name:'Synthetic'},{idProduct:'2',idExpansion:'4674',name:'Synthetic Other'}];
 const cards=products.map((p,i)=>({id:String(i),name:p.name,card_sets:[{...print,set_code:'X-00'+i}]}));
 const sets=[{set_name:print.set_name,set_code:'X'}];
 const noEvidence=decideExpansions(products,cards,sets,new Map());
 expect(noEvidence.expansions.get('4674')?.setName).toBeNull();
 expect(noEvidence.counts.confirmationOpenedExpansions).toBe(1);expect(noEvidence.counts.confirmationOpenedProducts).toBe(2);
 expect(decideExpansions(products,cards,sets,new Map([['692177',hit]])).expansions.get('4674')?.setName).toBe(print.set_name);
 expect(decideExpansions(products,cards,sets,new Map([['foreign-expansion',hit]])).expansions.get('4674')?.setName).toBeNull();
 expect(decideExpansions(products,cards,sets,new Map([['692177',hit],['2',{...hit,set_code:'Y-'}]])).expansions.get('4674')?.setName).toBeNull();
});
test.each(['Japanese','Asian-English','Korean','OCG'])('sealed %s vetoes a confirmed expansion without dropping products or prices',word=>{
 const products=[{idProduct:'692177',idExpansion:'4674',name:'Synthetic'}];
 const built=buildMappings(products,[{id:'1',name:'Synthetic',card_sets:[print]}],[{set_name:print.set_name,set_code:'X'}],new Map([['692177',hit]]),[new Map([['692177',125]])],new Map(),[{idExpansion:'4674',name:'Synthetic '+word+' Deck'}]);
 expect(built.resolved.get('692177')?.print).toBeUndefined();expect(built.expansions.get('4674')?.setName).toBeNull();
 expect(built.counts.sealedExcludedExpansions).toBe(1);expect(built.counts.sealedExcludedProducts).toBe(1);
});

test('cache-only mode never falls back to the network',async()=>{
 let calls=0;const request=createRequester({work:tmp(),day:'2026-11-14',signal:new AbortController().signal,offline:true,fetchImpl:async()=>{calls++;return Response.json([]);}});
 await expect(request.get('Synthetic Missing')).rejects.toMatchObject({code:'CACHE_MISS'});expect(calls).toBe(0);
});
test('a compound price prefix cannot confirm the shorter original set prefix',()=>{
 const ps=[{idProduct:'1',idExpansion:'10',name:'Synthetic'}];const cards=[{id:'1',name:'Synthetic',card_sets:[print]}];
 expect(decideExpansions(ps,cards,[{set_name:print.set_name,set_code:'X'}],new Map([['1',{...hit,set_code:'X-REGIONAL-'}]])).expansions.get('10')?.setName).toBeNull();
 expect(matchPrices(ps,[print],[{...hit,set_code:'X-REGIONAL-'}],[new Map([['1',125]])]).matches.size).toBe(0);
});

test('843226: price rarity overrides the cardinfo placeholder and records the disagreement',()=>{
 const ps=[{idProduct:'843226',idExpansion:'6069',name:'Synthetic'}];
 const bad={...print,set_code:'BLMM-EN037',set_name:'Synthetic Set',set_rarity:'New',set_rarity_code:''};
 const result=buildMappings(ps,[{id:'1',name:'Synthetic',card_sets:[bad]}],[{set_name:'Synthetic Set',set_code:'BLMM'}],new Map([['843226',{...hit,set_code:'BLMM-',set_rarity:'Ultra Rare'}]]),[new Map([['843226',125]])],new Map());
 expect(result.resolved.get('843226')?.print?.set_code).toBe('BLMM-EN037');
 expect(result.resolved.get('843226')?.rarity).toBe('Ultra Rare');
 expect(result.mappings.get('843226')?.priceRarity).toBe('Ultra Rare');
 expect(result.review).toContainEqual({reason:'rarity-conflict',ids:['843226'],infoRarity:'New',priceRarity:'Ultra Rare'});
});
test.each([
 ['another prefix',{set_code:'Y-'},{idProduct:'2',setCode:null,via:'price'}],
 ['an unmatched rarity',{set_rarity:'Shatterfoil'},{idProduct:'2',setCode:null,via:'price',priceRarity:'Shatterfoil'}],
])('set-code-ambiguous evidence with %s stays open instead of taking the last print',(_,patch,expected)=>{
 const ps=[1,2,3].map(n=>({idProduct:String(n),idExpansion:'10',name:'Synthetic'}));
 const prints=[print,{...print,set_rarity:'Ultra Rare',set_rarity_code:'(UR)'},{...print,set_rarity:'Secret Rare',set_rarity_code:'(ScR)'}];
 const cards=[{id:'1',name:'Synthetic',card_sets:[...prints,{...print,set_name:'Other Set',set_code:'O-001'}]}];
 const evidence=new Map([['1',{...hit,set_price:'1.00'}],['2',{...hit,set_rarity:'Ultra Rare',set_price:'2.00',...patch}],['3',{...hit,set_rarity:'Secret Rare',set_price:'3.00'}]]);
 const built=buildMappings(ps,cards,[{set_name:print.set_name,set_code:'X'}],evidence,[new Map([['1',100],['2',200],['3',300]])],new Map());
 expect(built.expansions.get('10')).toMatchObject({setName:'Synthetic Set',prefix:'X'});
 expect(built.review).toContainEqual({reason:'set-code-ambiguous',ids:['2']});
 expect(built.mappings.get('1')?.setCode).toBe('X-001');expect(built.mappings.get('2')).toEqual(expected);
 expect(built.resolved.get('2')?.print).toBeUndefined();
});
