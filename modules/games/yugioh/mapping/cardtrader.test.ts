import {expect,test,vi} from 'vitest';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {useTmpDir} from '../../../../tests/helpers/tmp';
import {createCardTraderRequester,loadCardTrader,measureCardTrader,type Blueprint} from './cardtrader';
const tmp=useTmpDir();
const expansions=[{id:1,game_id:4,code:'lob',name:'Legend of Blue Eyes'}];
const blueprint=(id:number,ids:number[],number='001'):Blueprint=>({id,game_id:4,expansion_id:1,name:'Synthetic',card_market_ids:ids,fixed_properties:{collector_number:number,yugioh_rarity:'Rare'}});
const print={set_name:'Synthetic Set',set_code:'LOB-EN001',set_rarity:'Rare',set_rarity_code:'(R)'};
test('counts coverage, agreement for rules 0–2, potential solutions and split conflicts without writing mappings',()=>{
 const products=Array.from({length:7},(_,i)=>({idProduct:String(i+1),idExpansion:String(i+1),name:'Synthetic'}));
 const resolved=new Map(products.map((p,i)=>[p.idProduct,{rule:Math.min(i,3) as 0|1|2|3,candidates:[],...(i<3?{print,rarity:'Rare'}:{})}]));
 const result=measureCardTrader(products,resolved,new Map([['5','Special Edition'],['6','Legend (V.1)'],['7','Legend (V.2)']]),expansions,[blueprint(1,[1,2,3,4]),blueprint(2,[5,6,7],'002')]);
 expect(result.summary.covered).toBe(7);expect(result.summary.agreementByRule).toEqual({0:1,1:1,2:1});expect(result.summary.possibleNumbers).toBe(4);
 const conflict=measureCardTrader(products,resolved,new Map([['1','Special Edition'],['2','Legend (V.1)'],['3','Legend (V.2)']]),expansions,[blueprint(1,[1,2,3],'002')]);
 expect(conflict.review).toHaveLength(3);expect(conflict.review.every(r=>r.reason==='cardtrader-conflict')).toBe(true);
 expect(conflict.summary.conflictsByEdition).toEqual({base:0,special:1});expect(conflict.summary.conflictsByOldSetVersion).toEqual({v1:1,v2:1,other:1});
 expect(resolved.get('4')?.print).toBeUndefined();
});
test('ambiguous, incomplete and mismatched names are not solutions; duplicate links count once',()=>{
 const products=[{idProduct:'1',name:'Synthetic'}];const resolved=new Map([['1',{rule:3 as const,candidates:[]}]]);
 expect(measureCardTrader(products,resolved,new Map(),expansions,[blueprint(1,[1]),blueprint(2,[1],'002')]).summary.possibleNumbers).toBe(0);
 expect(measureCardTrader(products,resolved,new Map(),expansions,[{...blueprint(1,[1]),name:'Other'}]).summary.possibleNumbers).toBe(0);
 expect(measureCardTrader(products,resolved,new Map(),expansions,[blueprint(1,[1],'' )]).summary.possibleNumbers).toBe(0);
 expect(measureCardTrader(products,resolved,new Map(),expansions,[blueprint(1,[1,1])]).summary.covered).toBe(1);
});
test('environment token, spacing, cache, and safe errors even for a leaking upstream',async()=>{
 vi.stubEnv('CARDTRADER_TOKEN','synthetic-secret');let now=0;const starts:number[]=[];
 const work=tmp();const request=createCardTraderRequester({work,signal:new AbortController().signal,now:()=>now,sleep:async ms=>{now+=ms;},fetchImpl:async(_url,opts)=>{expect(new Headers(opts?.headers).get('Authorization')).toBe('Bearer synthetic-secret');starts.push(now);return Response.json([]);}});
 await request.get('expansions');await request.get('expansions');await request.get('blueprints/export?expansion_id=1');
 expect(starts).toEqual([0,250]);expect(await readFile(join(work,'expansions.json'),'utf8')).not.toContain('synthetic-secret');
 const bad=createCardTraderRequester({work:tmp(),signal:new AbortController().signal,fetchImpl:async()=>{throw Error('synthetic-secret');}});
 await expect(bad.get('expansions')).rejects.toThrow(/^CARDTRADER_REQUEST_FAILED$/);
 vi.stubEnv('CARDTRADER_TOKEN','');expect(()=>createCardTraderRequester({work:tmp(),signal:new AbortController().signal})).toThrow(/^CARDTRADER_TOKEN_MISSING$/);vi.unstubAllEnvs();
});
test('real API allows null collector numbers and leaves them incomplete',async()=>{
 vi.stubEnv('CARDTRADER_TOKEN','synthetic-secret');
 const r=createCardTraderRequester({work:tmp(),signal:new AbortController().signal,fetchImpl:async()=>Response.json([{...blueprint(1,[1]),fixed_properties:{collector_number:null,yugioh_rarity:'Rare'}}])});
 await expect(r.get('blueprints/export?expansion_id=1')).resolves.toHaveLength(1);vi.unstubAllEnvs();
});
test('classifies old split versions from saved Cardmarket product paths, not shared expansion names',()=>{
 const products=[{idProduct:'1',name:'Synthetic'},{idProduct:'2',name:'Synthetic'}];
 const resolved=new Map(products.map(p=>[p.idProduct,{rule:0 as const,print,rarity:'Rare',candidates:[]}]));
 const paths=new Map([['1','/Legend-of-Blue-Eyes-White-Dragon/Synthetic-V1-Rare'],['2','/Legend-of-Blue-Eyes-White-Dragon/Synthetic-V2-Rare']]);
 expect(measureCardTrader(products,resolved,new Map(),expansions,[blueprint(1,[1,2],'002')],paths).summary.conflictsByOldSetVersion).toMatchObject({v1:1,v2:1,other:0});
});

test('excludes foreign-game accessories returned in a YGO expansion',async()=>{
 vi.stubEnv('CARDTRADER_TOKEN','synthetic-secret');
 const r=createCardTraderRequester({work:tmp(),signal:new AbortController().signal,sleep:async()=>{},fetchImpl:async url=>Response.json(String(url).endsWith('/expansions')?expansions:[blueprint(1,[1]),{...blueprint(2,[2]),game_id:3}])});
 expect((await loadCardTrader(r)).blueprints).toHaveLength(1);vi.unstubAllEnvs();
});

import {mkdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {infoUrl,setsUrl} from '../loader';
import {productListUrl} from '../../../sources/cardmarket/product-list';
test('CLI measurement uses saved inputs, emits counts and never changes stage-1 mappings',async()=>{
 const work=tmp();const day='2026-11-14';
 const cache=async(source:string,url:string,data:unknown)=>{const dir=join(work,'catalog',source);await mkdir(dir,{recursive:true});await writeFile(join(dir,createHash('sha256').update(url).digest('hex')+'.json'),JSON.stringify({data}));};
 await cache('cardmarket',productListUrl(3,'singles'),{products:[{idProduct:'1',name:'Synthetic'},{idProduct:'2',idExpansion:'2',name:'SYNTHETIC'}]});
 await cache('cardmarket',productListUrl(3),{products:[]});await cache('ygoprodeck',infoUrl,{data:[]});await cache('ygoprodeck',setsUrl,[]);
 await mkdir(join(work,'guides'));await writeFile(join(work,'guides',day+'.json'),JSON.stringify({priceGuides:[]}));
 const ct=join(work,'cardtrader',new Date().toISOString().slice(0,10));await mkdir(ct,{recursive:true});await writeFile(join(ct,'expansions.json'),JSON.stringify(expansions));await writeFile(join(ct,'1.json'),JSON.stringify([blueprint(1,[1])]));
 await mkdir(join(work,'responses',day),{recursive:true});await writeFile(join(work,'responses',day,createHash('sha256').update('Synthetic').digest('hex')+'.json'),JSON.stringify({day,data:[]}));
 const files=['prints.jsonl','review.jsonl'].map(f=>join('modules/games/yugioh/mapping',f));const before=await Promise.all(files.map(f=>readFile(f,'utf8')));
 const {stdout,stderr}=await promisify(execFile)('node',['--import','tsx','scripts/map-yugioh.ts','--cardtrader','--work',work,'--cached-day',day],{env:{...process.env,CARDTRADER_TOKEN:'synthetic-secret'}});
 const output=JSON.parse(stdout);expect(output.covered).toBe(1);expect(output.requests).toBe(0);expect(output.sample.drawn).toBe(1);expect(stdout+stderr).not.toContain('synthetic-secret');expect(stdout).not.toContain('Synthetic');
 expect(await Promise.all(files.map(f=>readFile(f,'utf8')))).toEqual(before);
});
test('reports conflicts separately for each old set and marks missing version evidence',()=>{
 const products=[{idProduct:'1',name:'Synthetic'}];const resolved=new Map([['1',{rule:0 as const,print,rarity:'Rare',candidates:[]}]]);
 const m=measureCardTrader(products,resolved,new Map(),expansions,[blueprint(1,[1],'002')]);
 expect(m.summary.oldSetConflicts).toEqual({LOB:{v1:0,v2:0,unclassified:1},MRD:{v1:0,v2:0,unclassified:0},MRL:{v1:0,v2:0,unclassified:0},PSV:{v1:0,v2:0,unclassified:0},LON:{v1:0,v2:0,unclassified:0},SDY:{v1:0,v2:0,unclassified:0},SDK:{v1:0,v2:0,unclassified:0}});
});
