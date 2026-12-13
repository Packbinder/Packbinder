// Explicit live maintenance tool; never loaded by the app or tests.
import {mkdir,readFile,writeFile,rename,realpath} from 'node:fs/promises';
import {join,resolve,relative,isAbsolute} from 'node:path';
import {createSourceFetcher} from '../src/core/catalog/fetch';
import {sources} from '../modules/sources';
import {infoUrl,setsUrl,cardSchema,setSchema,readMapping,type Card} from '../modules/games/yugioh/loader';
import {manifest} from '../modules/games/yugioh/manifest';
import {namedSingleSchema,productSchema,productListUrl} from '../modules/sources/cardmarket/product-list';
import {normalizeName} from '../modules/games/yugioh/names';
import {createRequester,priceEvidence,buildMappings,readCachedCatalog,cents,type Review,type Hit} from '../modules/games/yugioh/mapping/build';
import {z} from 'zod';
import {createHash} from 'node:crypto';
import {createCardTraderRequester,loadCardTrader,measureCardTrader,cardTraderNumber} from '../modules/games/yugioh/mapping/cardtrader';
import {resolvePrints,regionalExpansions} from '../modules/games/yugioh/loader';
async function cardTraderMeasurement(work:string,signal:AbortSignal,day:string){
 const dir=join(work,'cardtrader',new Date().toISOString().slice(0,10));
 await mkdir(dir,{recursive:true});const rel=relative(await realpath('.'),await realpath(dir));
 if(!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('../'))throw Error('CARDTRADER_WORK_MUST_BE_OUTSIDE_REPO');
 const request=createCardTraderRequester({work:dir,signal});
 // Compare against the saved stage-1 input, never mutate it or fetch YGO price responses.
 const singles=z.object({products:namedSingleSchema.array()}).parse(await readCachedCatalog(work,'cardmarket',productListUrl(3,'singles'))).products;
 const cards=z.object({data:cardSchema.array()}).parse(await readCachedCatalog(work,'ygoprodeck',infoUrl)).data;
 const sets=setSchema.array().parse(await readCachedCatalog(work,'ygoprodeck',setsUrl));
 const sealed=z.object({products:productSchema.array()}).parse(await readCachedCatalog(work,'cardmarket',productListUrl(3))).products.filter(p=>manifest.sealedCategories.map[p.categoryName]);
 const snapshot=await readMapping();const resolved=resolvePrints(singles,cards,sets,snapshot.mappings,snapshot.expansions,()=>{},regionalExpansions(sealed));
 const names=new Map([...snapshot.expansions].map(([id,e])=>[id,typeof e==='string'?e:e.name]));

 const guide=JSON.parse(await readFile(join(work,'guides',day+'.json'),'utf8')) as {priceGuides:{idProduct:number;trend:number|null}[]};
 const guides=[new Map(guide.priceGuides.flatMap(p=>{const c=cents(p.trend);return c===null?[]:[[String(p.idProduct),c] as [string,number]];}))];
 const groups=new Map<string,typeof singles>();for(const p of singles){const key=(p.idExpansion??'0')+'\0'+normalizeName(p.name);const ps=groups.get(key)??[];ps.push(p);groups.set(key,ps);}
 const requester=createRequester({work,day,signal,offline:true});const evidence=new Map<string,Hit>();
 const queryNames=new Map<string,string>();for(const p of singles)if(!queryNames.has(normalizeName(p.name)))queryNames.set(normalizeName(p.name),p.name.replaceAll('""','"'));
 for(const ps of groups.values()){const hits=await requester.get(queryNames.get(normalizeName(ps[0].name))!);for(const [id,h] of priceEvidence(ps,hits,guides).evidence)evidence.set(id,h);}
 const {expansions,blueprints}=await loadCardTrader(request);
 const result=measureCardTrader(singles,resolved,names,expansions,blueprints,new Map([...evidence].map(([id,h])=>[id,new URL(h.set_url).pathname])));
 const sample=[...result.solutions.keys()].sort((a,b)=>createHash('sha256').update('TCG-9-CardTrader-2026-11-19-'+a).digest('hex').localeCompare(createHash('sha256').update('TCG-9-CardTrader-2026-11-19-'+b).digest('hex'))).slice(0,20);
 const byId=new Map(singles.map(p=>[p.idProduct,p]));
 const sampleCounts={drawn:sample.length,priceEvidence:0,prefixAndRarityMatch:0,errors:0,withoutPriceEvidence:0,fullNumberMatch:0,fullNumberUnverified:0};
 for(const id of sample){const p=byId.get(id)!;const b=result.solutions.get(id)!;
 const h=evidence.get(id);
 if(h){sampleCounts.priceEvidence++;if(h.set_code.replace(/-+$/,'').toUpperCase()===b.prefix&&normalizeName(h.set_rarity)===normalizeName(b.rarity))sampleCounts.prefixAndRarityMatch++;else sampleCounts.errors++;}else sampleCounts.withoutPriceEvidence++;
 const ps=cards.filter(c=>normalizeName(c.name)===normalizeName(p.name)).flatMap(c=>c.card_sets).filter(q=>cardTraderNumber(q.set_code)===cardTraderNumber(b.number)&&normalizeName(q.set_rarity)===normalizeName(b.rarity));
 if(ps.length)sampleCounts.fullNumberMatch++;else sampleCounts.fullNumberUnverified++;
 }
 const summary={...result.summary,expansions:expansions.length,requests:request.requests,sample:sampleCounts};
 await writeFile(join(dir,'review.jsonl'),result.review.map(r=>JSON.stringify(r)).join('\n')+'\n');
 await writeFile(join(dir,'measurement.json'),JSON.stringify(summary,null,2)+'\n');console.log(JSON.stringify(summary));
}

async function main(){
 const arg=process.argv.indexOf('--work');if(arg<0||!process.argv[arg+1])throw Error('Usage: pnpm map:yugioh --work <dir>');
 const work=resolve(process.argv[arg+1]);await mkdir(work,{recursive:true});const started=Date.now();const cachedArg=process.argv.indexOf('--cached-day');const cachedDay=cachedArg<0?undefined:process.argv[cachedArg+1];if(cachedArg>=0&&(!cachedDay||!/^\d{4}-\d{2}-\d{2}$/.test(cachedDay)))throw Error('Invalid cached day');const day=cachedDay??new Date().toISOString().slice(0,10);
 const abort=new AbortController();for(const s of ['SIGINT','SIGTERM'] as const)process.on(s,()=>abort.abort());
 if(process.argv.includes('--cardtrader')){await cardTraderMeasurement(work,abort.signal,day);return;}
 const f=createSourceFetcher({sources,cacheDir:join(work,'catalog'),version:'0.1.0',signal:abort.signal});
 const fetchJson=(source:string,url:string)=>cachedDay?readCachedCatalog(work,source,url):f.fetchJson(source,url);
 const sealed=z.object({products:productSchema.array()}).parse(await fetchJson('cardmarket',productListUrl(3))).products.filter(p=>manifest.sealedCategories.map[p.categoryName]);
 const singles=z.object({products:namedSingleSchema.array()}).parse(await fetchJson('cardmarket','https://downloads.s3.cardmarket.com/productCatalog/productList/products_singles_3.json')).products;
 const cards:Card[]=z.object({data:cardSchema.array()}).parse(await fetchJson('ygoprodeck',infoUrl)).data.map(c=>({id:c.id,name:c.name,card_sets:c.card_sets,image:c.card_images[0]?.id}));
 const sets=setSchema.array().parse(await fetchJson('ygoprodeck',setsUrl));
 // Price responses intentionally bypass the catalog sanitizer in this tool only.
 const guideUrl='https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_3.json';
 const guide:{createdAt:string;priceGuides:{idProduct:number;trend:number|null}[]}=cachedDay?JSON.parse(await readFile(join(work,'guides',day+'.json'),'utf8')):await (async()=>{
 const response=await fetch(guideUrl,{signal:AbortSignal.any([abort.signal,AbortSignal.timeout(20_000)])});if(!response.ok)throw Error('Guide HTTP '+response.status);
 const value=await response.json() as {createdAt:string;priceGuides:{idProduct:number;trend:number|null}[]};
 if(!Number.isFinite(Date.parse(value.createdAt))||Date.now()-Date.parse(value.createdAt)>3*86400000)throw Error('Price Guide ist veraltet');
 await mkdir(join(work,'guides'),{recursive:true});await writeFile(join(work,'guides',day+'.json'),JSON.stringify(value));return value;
 })() as {createdAt:string;priceGuides:{idProduct:number;trend:number|null}[]};

 const guides:Map<string,number>[]=[];for(let n=0;n<3;n++){const d=new Date(Date.parse(day+'T00:00:00Z')-n*86400000).toISOString().slice(0,10);
 try{const g=n===0?guide:JSON.parse(await readFile(join(work,'guides',d+'.json'),'utf8')) as typeof guide;guides.push(new Map(g.priceGuides.flatMap(p=>{const c=cents(p.trend);return c===null?[]:[[String(p.idProduct),c] as [string,number]];})));}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}}
 const previous=await readMapping();const manual=new Map([...previous.mappings].filter(([,m])=>m.via==='manual'));const review:Review[]=[];const evidence=new Map<string,Hit>();
 const groups=new Map<string,typeof singles>();for(const p of singles){const key=(p.idExpansion??'0')+'\0'+normalizeName(p.name);const ps=groups.get(key)??[];ps.push(p);groups.set(key,ps);}
 // Every name is checked: regional counterexamples also occur in unique groups.
 const byName=new Map<string,(typeof singles)[]>();for(const ps of groups.values()){const name=normalizeName(ps[0].name);const gs=byName.get(name)??[];gs.push(ps);byName.set(name,gs);}
 const requester=createRequester({work,day,signal:abort.signal,offline:!!cachedDay});let processed=0;
 const progress=async()=>{const summary={day,names:byName.size,processed,requests:requester.requests,durationSeconds:Math.round((Date.now()-started)/1000)};await writeFile(join(work,'progress.json'),JSON.stringify(summary,null,2)+'\n');console.log(JSON.stringify(summary));};
 const save=async()=>{
 const built=buildMappings(singles,cards,sets,evidence,guides,manual,sealed);const {mappings,expansions,resolved:final}=built;const finalReview=[...review,...built.review];
 const dir=resolve('modules/games/yugioh/mapping');const rows=[...expansions].sort((a,b)=>Number(a[0])-Number(b[0])).map(([expansion,decision])=>({expansion,...decision}));
 const text=[...rows,...[...mappings.values()].sort((a,b)=>Number(a.idProduct)-Number(b.idProduct))].map(r=>JSON.stringify(r)).join('\n');
 await writeFile(join(dir,'prints.jsonl.tmp'),text+(text?'\n':''));await rename(join(dir,'prints.jsonl.tmp'),join(dir,'prints.jsonl'));
 const reviews=[...new Map(finalReview.map(r=>[JSON.stringify(r),r])).values()];
 await writeFile(join(dir,'review.jsonl.tmp'),reviews.map(r=>JSON.stringify(r)).join('\n')+(reviews.length?'\n':''));await rename(join(dir,'review.jsonl.tmp'),join(dir,'review.jsonl'));
 const summary={day,complete:processed===byName.size,groups:groups.size,names:byName.size,processed,products:singles.length,expansions:built.counts,rules:Object.fromEntries([0,1,2,3].map(rule=>[String(rule),[...final.values()].filter(r=>r.rule===rule).length])),via:Object.fromEntries(['price','exclusion','manual'].map(v=>[v,[...mappings.values()].filter(m=>m.via===v).length])),review:reviews.length,requests:requester.requests,durationSeconds:Math.round((Date.now()-started)/1000)};
 await writeFile(join(work,'summary.json'),JSON.stringify(summary,null,2)+'\n');console.log(JSON.stringify(summary));
 };
 try{for(const gs of byName.values()){
 const hits=await requester.get(gs[0][0].name.replaceAll('""','"'));
 for(const ps of gs){const matched=priceEvidence(ps,hits,guides);review.push(...matched.review);for(const [id,h] of matched.evidence)evidence.set(id,h);}
 processed++;if(processed%50===0)await progress();
 }}finally{await save();}

}
void main().catch(e=>{console.error(JSON.stringify({error:(e as {code?:string}).code??'MAPPING_FAILED',status:(e as {status?:number}).status}));process.exitCode=1;});
