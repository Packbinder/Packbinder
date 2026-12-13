// Explicit maintenance command. No app, package builder or loader imports this file.
import {readFile,writeFile,rename} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {setTimeout} from 'node:timers/promises';
import {z} from 'zod';
import {galleryUrl,GALLERY_PAGE,type Print} from '../modules/games/riftbound/loader';
import {namedSingleSchema,productListUrl} from '../modules/sources/cardmarket/product-list';
import {createCardTraderRequester,externalWork,loadCardTrader} from '../modules/games/riftbound/mapping/cardtrader';
import {buildOverrides,guidePrice} from '../modules/games/riftbound/mapping/build';
const gallerySchema=z.object({metadata:z.object({totalItems:z.number().int().nonnegative()}),data:z.array(z.object({
 id:z.string().min(1),name:z.string().min(1),subtitle:z.string().nullish(),publicCode:z.string().regex(/^[A-Z]+-[^/\s]+(\/\d+)?$/),
 set:z.object({value:z.object({id:z.string(),label:z.string()})}),rarity:z.object({value:z.object({label:z.string()})}),
 cardType:z.object({type:z.array(z.object({id:z.string()}))}),tags:z.object({tags:z.array(z.string())}).optional()
}))});
async function main(){
 const args=process.argv.slice(2);
 if(args.length!==3||args[0]!=='--cardtrader'||args[1]!=='--work'||!args[2])throw Error('USAGE_MAP_RIFTBOUND');
 const work=await externalWork(resolve(args[2]));
 const abort=new AbortController();for(const s of ['SIGINT','SIGTERM'] as const)process.on(s,()=>abort.abort());
 const day=new Date().toISOString().slice(0,10);const dir=await externalWork(join(work,day));
 const ct=createCardTraderRequester({work:await externalWork(join(dir,'cardtrader')),signal:abort.signal});
 const file='modules/games/riftbound/cardmarket-overrides.json';const before=await readFile(file,'utf8');
 const previous=z.record(z.string().regex(/^[1-9]\d*$/),z.string().min(1).nullable()).parse(JSON.parse(before));
 let last=0;
 async function get<T>(name:string,url:string,schema:z.ZodType<T>):Promise<T>{
 const path=join(dir,name+'.json');
 try{return schema.parse(JSON.parse(await readFile(path,'utf8')));}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw Error('INPUT_CACHE_INVALID');}
 await setTimeout(Math.max(0,last+250-Date.now()),undefined,{signal:abort.signal});last=Date.now();
 const r=await fetch(url,{headers:{'User-Agent':'packbinder/0.1.0',Accept:'application/json'},redirect:'error',signal:AbortSignal.any([abort.signal,AbortSignal.timeout(180_000)])});
 if(!r.ok){await r.body?.cancel();throw Object.assign(Error('PUBLIC_SOURCE_HTTP'),{status:r.status,source:name});}
 const parsed=schema.safeParse(await r.json());if(!parsed.success)throw Object.assign(Error('PUBLIC_SOURCE_SCHEMA'),{source:name,fields:[...new Set(parsed.error.issues.map(i=>i.path.filter(p=>typeof p==='string').join('.')))]});const data=parsed.data;await writeFile(path+'.tmp',JSON.stringify(data));await rename(path+'.tmp',path);return data;
 }
 const first=await get('gallery-0',galleryUrl(0),gallerySchema);
 const prints:Print[]=[];const ids=new Set<string>();
 for(let from=0;from===0||from<first.metadata.totalItems;from+=GALLERY_PAGE){
 const page=from===0?first:await get('gallery-'+from,galleryUrl(from),gallerySchema);
 if(page.metadata.totalItems!==first.metadata.totalItems||!page.data.length)throw Error('GALLERY_INCOMPLETE');
 for(const p of page.data){
 if(ids.has(p.id))continue;ids.add(p.id);
 if(!p.publicCode.startsWith(p.set.value.id+'-'))throw Error('GALLERY_SET');
 prints.push({id:p.id,name:p.name,subtitle:p.subtitle,publicCode:p.publicCode,set:p.set.value,rarity:p.rarity.value.label,tags:p.tags?.tags,legend:p.cardType.type.some(t=>t.id==='legend')});
 }}
 const singles=await get('singles',productListUrl(22,'singles'),z.object({products:namedSingleSchema.array()}));
 const guide=await get('guide','https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_22.json',z.object({createdAt:z.string(),priceGuides:z.array(z.object({idProduct:z.number().int().positive(),trend:z.number().nullable(), 'trend-foil':z.number().nullish()}))}));
 if(!Number.isFinite(Date.parse(guide.createdAt))||Date.now()-Date.parse(guide.createdAt)>3*86400000||Date.parse(guide.createdAt)>Date.now()+86400000)throw Error('GUIDE_DATE');
 const {expansions,blueprints}=await loadCardTrader(ct);
 const groups=await get('tcg-groups','https://tcgcsv.com/tcgplayer/89/groups',z.object({success:z.literal(true),results:z.array(z.object({groupId:z.number().int().positive()}))}));
 const tcg=new Map<number,{number:string;name:string}>();
 for(const g of groups.results){
 const data=await get('tcg-'+g.groupId,'https://tcgcsv.com/tcgplayer/89/'+g.groupId+'/products',z.object({success:z.literal(true),results:z.array(z.object({productId:z.number().int().positive(),name:z.string(),extendedData:z.array(z.object({name:z.string(),value:z.string()})).nullish().transform(rows=>(rows??[]).filter(r=>r.name==='Number'))}))}));
 for(const p of data.results){if(tcg.has(p.productId))throw Error('TCG_DUPLICATE');tcg.set(p.productId,{number:p.extendedData.find(e=>e.name==='Number')?.value??'',name:p.name});}
 }
 const prices=new Map(guide.priceGuides.flatMap(p=>{const value=guidePrice(p.trend,p['trend-foil']);return value!==undefined?[[String(p.idProduct),value] as [string,number]]:[];}));
 const result=buildOverrides({prints,products:singles.products,blueprints,tcg,prices,previous,expansionCodes:new Map(expansions.map(e=>[e.id,e.code])),trust:prints.length<first.metadata.totalItems?'normal':'all'});
 const sample=[...result.evidence].sort((a,b)=>createHash('sha256').update('TCG-14-2026-11-26-'+a.product).digest('hex').localeCompare(createHash('sha256').update('TCG-14-2026-11-26-'+b.product).digest('hex'))).slice(0,20);
 const report={day,guideDate:guide.createdAt,announced:first.metadata.totalItems,prints:prints.length,products:singles.products.length,automatic:result.automatic,previous:Object.keys(previous).length,added:result.evidence.filter(e=>!Object.hasOwn(previous,e.product)).length,validated:result.evidence.length,removed:result.removed,rejected:result.rejected,requests:ct.requests,evidence:result.evidence,review:result.review,existingConflictCount:result.existingConflicts.length,existingConflicts:result.existingConflicts,sample};
 await writeFile(join(dir,'measurement.json'),JSON.stringify(report,null,2)+'\n');
 abort.signal.throwIfAborted();if(await readFile(file,'utf8')!==before)throw Error('OVERRIDES_CHANGED');
 await writeFile(file+'.tmp',JSON.stringify(result.overrides,null,2)+'\n');await rename(file+'.tmp',file);
 console.log(JSON.stringify({...report,evidence:undefined,review:undefined,existingConflicts:undefined,sample:undefined}));
}
void main().catch(e=>{const safe=e instanceof Error&&/^[A-Z_]+$/.test(e.message)?e.message:'MAPPING_FAILED';console.error(JSON.stringify({error:(e as {code?:string}).code==='CARDTRADER_SCHEMA_INVALID'?'CARDTRADER_SCHEMA_INVALID':safe,status:(e as {status?:number}).status,fields:(e as {fields?:string[]}).fields,source:(e as {source?:string}).source}));process.exitCode=1;});
