// Maintenance measurement only. Never imported by the app or a source module.
import {mkdir,readFile,writeFile,rename} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout} from 'node:timers/promises';
import {z} from 'zod';
import {normalizeName} from '../names';
import type {Resolution,Single} from '../loader';
const expansionSchema=z.object({id:z.number().int().positive(),game_id:z.number().int(),code:z.string(),name:z.string()});
const blueprintSchema=z.object({id:z.number().int().positive(),game_id:z.number().int(),expansion_id:z.number().int().nullable(),name:z.string(),card_market_ids:z.array(z.union([z.number().int().positive(),z.string().regex(/^\d+$/)])),fixed_properties:z.object({collector_number:z.string().nullish(),yugioh_rarity:z.string().nullish()})});
export type Blueprint=z.infer<typeof blueprintSchema>;
export type Expansion=z.infer<typeof expansionSchema>;
export const cardTraderNumber=(code:string)=>code.toUpperCase().replace(/-+(?:EN|DE|FR|IT|ES|PT|E|G|F|I|S)(?=\d)/,'-');
const rarity=(value:string)=>normalizeName(value).replace(/[^a-z0-9]/g,'').replace(/srare$/,'rare');
export function createCardTraderRequester(opts:{work:string;signal:AbortSignal;fetchImpl?:typeof fetch;now?:()=>number;sleep?:(ms:number)=>Promise<void>}){
 const token=process.env.CARDTRADER_TOKEN;if(!token)throw Error('CARDTRADER_TOKEN_MISSING');
 const now=opts.now??Date.now;const sleep=opts.sleep??(async ms=>{await setTimeout(ms,undefined,{signal:opts.signal});});let last=-Infinity;let requests=0;
 return {get requests(){return requests;},async get(path:string):Promise<unknown>{
 // Restrict both URL and filename; no redirect may forward the bearer credential.
 if(!/^(expansions|blueprints\/export\?expansion_id=[1-9]\d*)$/.test(path))throw Error('CARDTRADER_PATH');
 const file=join(opts.work,path==='expansions'?'expansions.json':path.split('=')[1]+'.json');
 opts.signal.throwIfAborted();
 try{return JSON.parse(await readFile(file,'utf8'));}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw Error('CARDTRADER_CACHE_INVALID');}
 try{
 await sleep(Math.max(0,last+250-now()));opts.signal.throwIfAborted();last=now();requests++;
 const response=await (opts.fetchImpl??fetch)('https://api.cardtrader.com/api/v2/'+path,{headers:{Authorization:'Bearer '+token,Accept:'application/json'},redirect:'error',signal:AbortSignal.any([opts.signal,AbortSignal.timeout(180_000)])});
 if(!response.ok){await response.body?.cancel();throw Error('HTTP');}
 const data:unknown=await response.json();
 // Save only validated, selected catalog fields, never headers or upstream diagnostics.
 const clean=path==='expansions'?expansionSchema.array().parse(data):blueprintSchema.array().parse(data);
 await mkdir(opts.work,{recursive:true});await writeFile(file+'.tmp',JSON.stringify(clean));await rename(file+'.tmp',file);return clean;
 }catch(e){throw Object.assign(Error('CARDTRADER_REQUEST_FAILED'),{code:e instanceof z.ZodError?'CARDTRADER_SCHEMA_INVALID':'CARDTRADER_REQUEST_FAILED'});}
 }};
}
export async function loadCardTrader(request:ReturnType<typeof createCardTraderRequester>){
 const expansions=expansionSchema.array().parse(await request.get('expansions')).filter(e=>e.game_id===4);const blueprints:Blueprint[]=[];
 for(const e of expansions){const rows=blueprintSchema.array().parse(await request.get('blueprints/export?expansion_id='+e.id));
 if(rows.some(b=>b.expansion_id!==e.id))throw Object.assign(Error('CARDTRADER_EXPANSION_MISMATCH'),{code:'CARDTRADER_EXPANSION_MISMATCH'});blueprints.push(...rows.filter(b=>b.game_id===4));}
 return {expansions,blueprints};
}
export function measureCardTrader(products:Single[],resolved:Map<string,Resolution>,expansionNames:Map<string,string>,expansions:Expansion[],blueprints:Blueprint[],productPaths:Map<string,string>=new Map()){
 const exps=new Map(expansions.map(e=>[e.id,e]));
 const links=new Map<string,{number:string;rarity:string;name:string;prefix:string}[]>();
 for(const b of blueprints){const e=b.expansion_id===null?undefined:exps.get(b.expansion_id);if(!e||b.game_id!==4)continue;
 const n=b.fixed_properties.collector_number?.trim()??'';const code=e.code.toUpperCase();const number=n?(n.toUpperCase().startsWith(code+'-')?n.toUpperCase():code+'-'+n.toUpperCase()):'';
 for(const id of new Set(b.card_market_ids.map(String))){const rows=links.get(id)??[];rows.push({number,rarity:b.fixed_properties.yugioh_rarity?.trim()??'',name:b.name,prefix:code});links.set(id,rows);}}
 const oldSetConflicts:Record<string,{v1:number;v2:number;unclassified:number}>=Object.fromEntries(['LOB','MRD','MRL','PSV','LON','SDY','SDK'].map(code=>[code,{v1:0,v2:0,unclassified:0}]));
 const summary={oldSetConflicts,products:products.length,blueprints:blueprints.length,blueprintsWithCardmarketIds:blueprints.filter(b=>b.card_market_ids.length).length,covered:0,incomplete:0,ambiguous:0,nameConflicts:0,agreementByRule:{0:0,1:0,2:0},comparedByRule:{0:0,1:0,2:0},conflicts:0,conflictsByEdition:{base:0,special:0},conflictsByOldSetVersion:{v1:0,v2:0,other:0},knownNumbers:0,knownRarities:0,possibleNumbers:0,possibleRarities:0};
 const review:{reason:'cardtrader-conflict';idProduct:string;kind:string}[]=[];const solutions=new Map<string,{number:string;rarity:string;prefix:string}>();
 const conflict=(p:Single,kind:string,number:string)=>{
 summary.conflicts++;const name=(expansionNames.get(p.idExpansion??'0')??'')+' '+(productPaths.get(p.idProduct)??'');
 const version=/^(LOB|MRD|MRL|PSV|LON|SDY|SDK)-/.test(number)&&/\bV\.?\s*[12]\b/i.test(name)?/\bV\.?\s*1\b/i.test(name)?'v1':'v2':'other';
 summary.conflictsByOldSetVersion[version]++;
 const old=oldSetConflicts[number.split('-')[0]];if(old)old[version==='other'?'unclassified':version]++;
 // Old split sets have their own bucket rather than being counted as base editions.
 if(version==='other')summary.conflictsByEdition[/special edition/i.test(name)?'special':'base']++;
 review.push({reason:'cardtrader-conflict',idProduct:p.idProduct,kind});
 };
 for(const p of products){const r=resolved.get(p.idProduct);if(r?.print)summary.knownNumbers++;if(r?.rarity)summary.knownRarities++;
 const rows=links.get(p.idProduct);if(!rows)continue;summary.covered++;
 const unique=[...new Map(rows.map(b=>[cardTraderNumber(b.number)+'|'+rarity(b.rarity)+'|'+normalizeName(b.name),b])).values()];
 if(unique.length!==1){summary.ambiguous++;conflict(p,'multiple-blueprints',rows[0].number);continue;}const b=unique[0];
 if(!b.number||!b.rarity||!b.prefix){summary.incomplete++;continue;}
 if(normalizeName(b.name)!==normalizeName(p.name)){summary.nameConflicts++;conflict(p,'name',b.number);continue;}
 const rule=r?.rule??3;if(rule!==3)summary.comparedByRule[rule]++;
 if(r?.print){if(cardTraderNumber(r.print.set_code)===cardTraderNumber(b.number)&&rarity(r.rarity??r.print.set_rarity)===rarity(b.rarity))summary.agreementByRule[rule as 0|1|2]++;else conflict(p,'number-or-rarity',b.number);}
 else if(r?.rarity&&rarity(r.rarity)!==rarity(b.rarity))conflict(p,'rarity',b.number);
 else{summary.possibleNumbers++;if(!r?.rarity)summary.possibleRarities++;solutions.set(p.idProduct,b);}
 }
 return {summary,review,solutions};
}
