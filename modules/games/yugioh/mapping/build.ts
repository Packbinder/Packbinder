import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile,rename} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout} from 'node:timers/promises';
import {z} from 'zod';
import {priceMinor} from '../../../../src/core/pricing/store/import';
import {knownRarities} from '../rarities';
import {normalizeName} from '../names';
import {resolvePrints,printKey,type Card,type Mapping,type Print,type Single,type ExpansionDecision, inferExpansion,prefix,setSchema,regionalExpansions,type SealedName} from '../loader';
export const hitSchema=z.object({set_name:z.string(),set_code:z.string(),set_rarity:z.string(),set_price:z.union([z.string(),z.number()]),set_url:z.string()});
export type Hit=z.infer<typeof hitSchema>;
const responseHitSchema=hitSchema.extend({set_name:z.string().nullable(),set_code:z.string().nullable(),set_rarity:z.string().nullable(),set_price:z.union([z.string(),z.number()]).nullable(),set_url:z.string().nullable()});
const parseHits=(raw:unknown):Hit[]=>raw===false?[]:responseHitSchema.array().parse(raw).filter((h):h is Hit=>!!h.set_name&&!!h.set_code&&!!h.set_rarity&&h.set_price!==null&&!!h.set_url);
export const cents=(v:unknown)=>priceMinor(typeof v==='string'?Number(v):v);
const setPrefix=(code:string)=>code.replace(/-+$/,'').toUpperCase();
export type Review={reason:string;ids:string[];infoRarity?:string;priceRarity?:string};
export function priceEvidence(products:Single[],hits:Hit[],guides:Map<string,number>[]){
 const review:Review[]=[];const productHits=new Map<string,Hit[]>();const evidence=new Map<string,Hit>();
 const valid=hits.filter(h=>{try{const u=new URL(h.set_url);return u.hostname==='www.cardmarket.com'&&u.pathname.includes('/YuGiOh/Products/Singles/');}catch{return false;}});
 for(const h of valid){const value=cents(h.set_price);if(value===null)continue;const ids=products.filter(p=>guides.some(g=>g.get(p.idProduct)===value)).map(p=>p.idProduct);if(ids.length!==1){if(ids.length)review.push({reason:'price-ambiguous',ids});continue;}
 const list=productHits.get(ids[0])??[];list.push(h);productHits.set(ids[0],list);}
 for(const [id,hs] of productHits){
 const identities=new Set(hs.map(h=>new URL(h.set_url).pathname+'|'+h.set_rarity+'|'+h.set_code));
 if(identities.size!==1){review.push({reason:'day-conflict',ids:[id]});continue;}evidence.set(id,hs[0]);
 }
 return {evidence,review};
}
export function matchPrices(products:Single[],prints:Print[],hits:Hit[],guides:Map<string,number>[]) {
 const {evidence,review}=priceEvidence(products,hits,guides);const options=new Map<string,Print[]>();
 for(const [id,h] of evidence){
 const prefixed=[...new Map(prints.filter(p=>p.set_code.toUpperCase().startsWith(setPrefix(h.set_code)+'-')).map(p=>[printKey(p),p])).values()];const sameRarity=prefixed.filter(p=>normalizeName(p.set_rarity)===normalizeName(h.set_rarity));const ps=sameRarity.length?sameRarity:prefixed;
 if(ps.length!==1){review.push({reason:'set-code-ambiguous',ids:[id]});continue;}options.set(id,ps);
 }
 const matches=new Map<string,Print>();const counts=new Map<string,number>();for(const ps of options.values())counts.set(printKey(ps[0]),(counts.get(printKey(ps[0]))??0)+1);
 for(const [id,ps] of options){if(counts.get(printKey(ps[0]))===1)matches.set(id,ps[0]);else review.push({reason:'print-ambiguous',ids:[id]});}
 return {matches,review};
}
export function decideExpansions(singles:Single[],cards:Card[],sets:z.infer<typeof setSchema>[],evidence:Map<string,Hit>,sealed:SealedName[]=[]){
 const byName=new Map<string,Card[]>();for(const c of cards){const n=normalizeName(c.name);const cs=byName.get(n)??[];cs.push(c);byName.set(n,cs);}
 const groups=new Map<string,Single[]>();for(const p of singles){const exp=p.idExpansion??'0';const ps=groups.get(exp)??[];ps.push(p);groups.set(exp,ps);}
 const setPrefixes=new Map<string,Set<string>>();for(const c of cards)for(const p of c.card_sets){const codes=setPrefixes.get(p.set_name)??new Set<string>();codes.add(prefix(p.set_code));setPrefixes.set(p.set_name,codes);}
 for(const name of new Set(sets.map(s=>s.set_name)))setPrefixes.set(name,new Set(sets.filter(s=>s.set_name===name).map(s=>setPrefix(s.set_code))));
 const expansions=new Map<string,ExpansionDecision>();const review:Review[]=[];let ambiguous=0;let resolved=0;let contradictions=0;let remaining=0;let confirmationOpenedExpansions=0;let confirmationOpenedProducts=0;let sealedExcludedExpansions=0;let sealedExcludedProducts=0;const excluded=regionalExpansions(sealed);
 for(const [exp,ps] of groups){
 const inferred=inferExpansion(ps,byName);if(!inferred)ambiguous++;
 const votes=new Map<string,{name:string;prefix:string;count:number}>();let total=0;
 for(const p of ps){const h=evidence.get(p.idProduct);if(!h)continue;const code=setPrefix(h.set_code);if(!code)continue;total++;const key=h.set_name+'|'+code;const v=votes.get(key)??{name:h.set_name,prefix:code,count:0};v.count++;votes.set(key,v);}
 const winner=[...votes.values()].sort((a,b)=>b.count-a.count)[0];
 const majority=winner&&winner.count>total/2?winner:undefined;
 const matches=majority?sets.filter(s=>setPrefix(s.set_code)===majority.prefix):[];
 const inferredPrefixes=inferred?setPrefixes.get(inferred)??new Set<string>():new Set<string>();
 const conflict=!!inferred&&[...votes.values()].some(v=>!inferredPrefixes.has(v.prefix));
 if(conflict){contradictions++;review.push({reason:'expansion-prefix-conflict',ids:[exp]});}
 const previousChoice=(!inferred||conflict)?majority&&matches.length===1?matches[0].set_name:null:inferred;
 const confirmed=total>0&&!conflict;
 let setName=inferred?(confirmed?inferred:null):majority&&matches.length===1?matches[0].set_name:null;
 if(inferred&&!confirmed&&previousChoice){confirmationOpenedExpansions++;confirmationOpenedProducts+=ps.length;review.push({reason:'expansion-unconfirmed',ids:[exp]});}
 if(excluded.has(exp)){sealedExcludedExpansions++;sealedExcludedProducts+=ps.length;setName=null;review.push({reason:'expansion-regional-sealed',ids:[exp]});}
 expansions.set(exp,{name:majority?.name??'Cardmarket '+exp,setName,prefix:majority?.prefix??null,via:'price',votes:majority?.count??0,total});
 if(setName){if(!inferred)resolved++;}else remaining++;

 }
 return {expansions,review,counts:{ambiguous,resolved,remaining,contradictions,confirmationOpenedExpansions,confirmationOpenedProducts,sealedExcludedExpansions,sealedExcludedProducts}};
}
export function createRequester(opts:{work:string;day:string;signal:AbortSignal;offline?:boolean;fetchImpl?:typeof fetch;now?:()=>number;sleep?:(ms:number)=>Promise<void>}){
 const now=opts.now??Date.now;const sleep=opts.sleep??(async ms=>{await setTimeout(ms,undefined,{signal:opts.signal});});let last=-Infinity;let requests=0;
 return {get requests(){return requests;},async get(name:string):Promise<Hit[]>{
 opts.signal.throwIfAborted();const dir=join(opts.work,'responses',opts.day);await mkdir(dir,{recursive:true});const file=join(dir,createHash('sha256').update(name).digest('hex')+'.json');
 try {const cached=JSON.parse(await readFile(file,'utf8'));if(cached.day===opts.day)return parseHits(cached.data);}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
 if(opts.offline)throw Object.assign(Error('Tagesantwort fehlt im Cache'),{code:'CACHE_MISS'});
 let status:number|null=null;
 for(let attempt=0;attempt<3;attempt++){
 await sleep(Math.max(0,last+1000-now()));opts.signal.throwIfAborted();last=now();requests++;
 try{const response=await (opts.fetchImpl??fetch)('https://ygoprodeck.com/api/card/getCardPrices.php?'+new URLSearchParams({cardname:name,store:'cardmarket'}),{headers:{'User-Agent':'Packbinder/0.1.0 (+https://github.com/frankfurth/packbinder)',Accept:'application/json'},signal:AbortSignal.any([opts.signal,AbortSignal.timeout(20_000)]),redirect:'error'});
 status=response.status;
 if(response.status===403||response.status===429){await response.body?.cancel();throw Object.assign(Error('Sperre erkannt'),{code:'SOURCE_BANNED',status:response.status});}
 if(!response.ok){await response.body?.cancel();throw Object.assign(Error('HTTP '+response.status),{code:'SOURCE_HTTP',status:response.status});}
 const raw=await response.json();await writeFile(file+'.tmp',JSON.stringify({day:opts.day,fetchedAt:new Date(now()).toISOString(),data:raw}));await rename(file+'.tmp',file);return parseHits(raw);
 }catch(e){opts.signal.throwIfAborted();if(attempt===2||e instanceof z.ZodError||e instanceof Error&&e.message.includes('Sperre')){await writeFile(join(opts.work,'failure.json'),JSON.stringify({day:opts.day,name,status,error:e instanceof Error?e.name:'unknown',message:e instanceof Error?e.message:'Abruf fehlgeschlagen'},null,2)+'\n');throw e;}await sleep((attempt+1)*5000);}
 }throw Error('Abruf fehlgeschlagen');
 }};
}

export function buildMappings(singles:Single[],cards:Card[],sets:z.infer<typeof setSchema>[],evidence:Map<string,Hit>,guides:Map<string,number>[],manual:Map<string,Mapping>,sealed:SealedName[]=[]){
 const decisions=decideExpansions(singles,cards,sets,evidence,sealed);const excluded=regionalExpansions(sealed);const mappings=new Map(manual);const review=[...decisions.review];
 for(const p of singles){const h=evidence.get(p.idProduct);const d=decisions.expansions.get(p.idExpansion??'0');if(h&&d?.setName&&d.prefix===setPrefix(h.set_code)&&!excluded.has(p.idExpansion??'0')){const prior=mappings.get(p.idProduct);mappings.set(p.idProduct,{...(prior??{idProduct:p.idProduct,setCode:null,via:'price'}),priceRarity:h.set_rarity});}}
 const base=resolvePrints(singles,cards,sets,mappings,decisions.expansions,()=>{},excluded);
 const groups=new Map<string,Single[]>();for(const p of singles){const key=(p.idExpansion??'0')+'\0'+normalizeName(p.name);const ps=groups.get(key)??[];ps.push(p);groups.set(key,ps);}
 for(const ps of groups.values()){
 const hits=ps.flatMap(p=>evidence.has(p.idProduct)?[evidence.get(p.idProduct)!]:[]);const candidates=base.get(ps[0].idProduct)?.candidates??[];
 for(const p of ps)for(const c of base.get(p.idProduct)?.candidates??[])if(!knownRarities.has(c.set_rarity))review.push({reason:'unknown-rarity',ids:[p.idProduct],infoRarity:c.set_rarity});
 const matched=matchPrices(ps,candidates,hits,guides);review.push(...matched.review);
 // Price evidence without a unique print is written as an open row, so rules 1 and 2 cannot assign it later.
 for(const r of matched.review)if(r.reason==='set-code-ambiguous'||r.reason==='print-ambiguous')for(const id of r.ids)if(!mappings.has(id))mappings.set(id,{idProduct:id,setCode:null,via:'price'});
 for(const [id,p] of matched.matches)if(!manual.has(id))mappings.set(id,{idProduct:id,setCode:p.set_code,rarity:p.set_rarity,rarityCode:p.set_rarity_code,priceRarity:evidence.get(id)!.set_rarity,via:'price'});
 }
 const resolved=resolvePrints(singles,cards,sets,mappings,decisions.expansions,()=>{},excluded);
 for(const [id,r] of resolved)if(r.rule===2&&r.print&&!manual.has(id))mappings.set(id,{idProduct:id,setCode:r.print.set_code,rarity:r.print.set_rarity,rarityCode:r.print.set_rarity_code,...(mappings.get(id)?.priceRarity?{priceRarity:mappings.get(id)!.priceRarity}:{}),via:'exclusion'});
 for(const [id,r] of resolved){const h=mappings.get(id)?.priceRarity;if(r.print&&h&&r.print.set_rarity!==h)review.push({reason:'rarity-conflict',ids:[id],infoRarity:r.print.set_rarity,priceRarity:h});}
 return {mappings,expansions:decisions.expansions,review,resolved,counts:{...decisions.counts,rarityConflicts:review.filter(r=>r.reason==='rarity-conflict').length,unknownRarityProducts:new Set(review.filter(r=>r.reason==='unknown-rarity').flatMap(r=>r.ids)).size}};
}

export async function readCachedCatalog(work:string,source:string,url:string){
 return JSON.parse(await readFile(join(work,'catalog',encodeURIComponent(source),createHash('sha256').update(url).digest('hex')+'.json'),'utf8')).data as unknown;
}
