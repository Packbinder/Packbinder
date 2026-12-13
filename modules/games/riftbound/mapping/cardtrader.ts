// Maintenance measurement only. Never imported by the app or a source module.
import {mkdir,readFile,writeFile,rename} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout} from 'node:timers/promises';
import {z} from 'zod';
import {realpath} from 'node:fs/promises';
import {relative,isAbsolute} from 'node:path';
const expansionSchema=z.object({id:z.number().int().positive(),game_id:z.number().int(),code:z.string(),name:z.string()});
const blueprintSchema=z.object({id:z.number().int().positive(),game_id:z.number().int(),expansion_id:z.number().int().nullable(),name:z.string(),tcg_player_id:z.number().int().positive().nullish(),card_market_ids:z.array(z.union([z.number().int().positive(),z.string().regex(/^\d+$/)])),fixed_properties:z.object({collector_number:z.string().nullish()})});
export type Blueprint=z.infer<typeof blueprintSchema>;
export type Expansion=z.infer<typeof expansionSchema>;
export async function externalWork(work:string){
 await mkdir(work,{recursive:true});const actual=await realpath(work);const rel=relative(await realpath('.'),actual);
 if(!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('../'))throw Error('WORK_OUTSIDE_REPO');
 return actual;
}
export function createCardTraderRequester(opts:{work:string;signal:AbortSignal;fetchImpl?:typeof fetch;now?:()=>number;sleep?:(ms:number)=>Promise<void>}){
 const token=process.env.CARDTRADER_TOKEN;if(!token)throw Error('CARDTRADER_TOKEN_MISSING');
 const now=opts.now??Date.now;const sleep=opts.sleep??(async ms=>{await setTimeout(ms,undefined,{signal:opts.signal});});let last=-Infinity;let requests=0;
 return {get requests(){return requests;},async get(path:string):Promise<unknown>{
 // Restrict both URL and filename; no redirect may forward the bearer credential.
 if(!/^(games|expansions|blueprints\/export\?expansion_id=[1-9]\d*)$/.test(path))throw Error('CARDTRADER_PATH');
 const file=join(opts.work,path==='games'?'games.json':path==='expansions'?'expansions.json':path.split('=')[1]+'.json');
 opts.signal.throwIfAborted();
 const schema=path==='games'?z.object({id:z.number(),name:z.string()}).array():path==='expansions'?expansionSchema.array():blueprintSchema.array();
 try{return schema.parse(JSON.parse(await readFile(file,'utf8')));}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw Error('CARDTRADER_CACHE_INVALID');}
 try{
 await sleep(Math.max(0,last+250-now()));opts.signal.throwIfAborted();last=now();requests++;
 const response=await (opts.fetchImpl??fetch)('https://api.cardtrader.com/api/v2/'+path,{headers:{Authorization:'Bearer '+token,Accept:'application/json'},redirect:'error',signal:AbortSignal.any([opts.signal,AbortSignal.timeout(180_000)])});
 if(!response.ok){await response.body?.cancel();throw Object.assign(Error('HTTP'),{status:response.status});}
 const data:unknown=await response.json();
 // Save only validated, selected catalog fields, never headers or upstream diagnostics.
 const clean=schema.parse(path==='games'?z.object({array:z.array(z.unknown())}).parse(data).array:data);
 await mkdir(opts.work,{recursive:true});await writeFile(file+'.tmp',JSON.stringify(clean));await rename(file+'.tmp',file);return clean;
 }catch(e){throw Object.assign(Error('CARDTRADER_REQUEST_FAILED'),{code:e instanceof z.ZodError?'CARDTRADER_SCHEMA_INVALID':'CARDTRADER_REQUEST_FAILED',status:(e as {status?:number}).status,fields:e instanceof z.ZodError?[...new Set(e.issues.map(i=>i.path.filter(p=>typeof p==='string').join('.')))]:undefined});}
 }};
}
export async function loadCardTrader(request:ReturnType<typeof createCardTraderRequester>){
 const games=z.object({id:z.number(),name:z.string()}).array().parse(await request.get('games'));
 if(!games.some(g=>g.id===22&&g.name.toLowerCase()==='riftbound'))throw Error('CARDTRADER_GAME_MISMATCH');
 const expansions=expansionSchema.array().parse(await request.get('expansions')).filter(e=>e.game_id===22);const blueprints:Blueprint[]=[];
 for(const e of expansions){const rows=blueprintSchema.array().parse(await request.get('blueprints/export?expansion_id='+e.id));
 if(rows.some(b=>b.expansion_id!==e.id))throw Object.assign(Error('CARDTRADER_EXPANSION_MISMATCH'),{code:'CARDTRADER_EXPANSION_MISMATCH'});blueprints.push(...rows.filter(b=>b.game_id===22));}
 return {expansions,blueprints};
}
