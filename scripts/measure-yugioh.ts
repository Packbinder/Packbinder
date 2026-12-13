// Public catalog measurement. No production database, no vendor prices in the output.
import {writeFile,readFile,readdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {createYugioh,infoUrl,setsUrl,cardSchema,setSchema,readMapping,resolvePrints,inferExpansion,printKey,prefix,type Card,type Single} from '../modules/games/yugioh/loader';
import {namedSingleSchema,productListUrl} from '../modules/sources/cardmarket/product-list';
import {sources} from '../modules/sources';
import {createSourceFetcher} from '../src/core/catalog/fetch';
import {z} from 'zod';
import {readCachedCatalog} from '../modules/games/yugioh/mapping/build';
import {regionalExpansions,type SealedName} from '../modules/games/yugioh/loader';
import {normalizeName} from '../modules/games/yugioh/names';
async function main(){
 const output=process.argv[2];const work=process.argv[3];if(!output||!work)throw Error('Usage: tsx scripts/measure-yugioh.ts <output.json> <work>');
 const snapshot=await readMapping();const yugioh=createYugioh(snapshot);
 const signal=new AbortController().signal;const f=createSourceFetcher({sources,cacheDir:join(resolve(work),'catalog'),version:'0.1.0',signal});
 let cards:Card[]=[];let singles:Single[]=[];let sets:z.infer<typeof setSchema>[]=[];let expectedSealed=0;let sealedNames:SealedName[]=[];let cardCount=0;let sealed=0;let images=0;let setCount=0;
 const identities=new Set<string>();const numbers=new Set<string>();let duplicateNumbers=0;const printOwners=new Map<string,number>();const setStats=new Map<string,{cards:number;proved:number;open:number;sealed:number}>();
 const stats=(exp:string)=>{let s=setStats.get(exp);if(!s){s={cards:0,proved:0,open:0,sealed:0};setStats.set(exp,s);}return s;};
 for await(const r of yugioh.load({signal,known:{setState:async()=>null,setsToRefresh:async()=>[]},log(){},async fetchJson(source,url){
 const data=process.argv.includes('--cached')?await readCachedCatalog(resolve(work),source,url):await f.fetchJson(source,url);
 if(url===infoUrl)cards=z.object({data:cardSchema.array()}).parse(data).data.map(c=>({id:c.id,name:c.name,card_sets:c.card_sets,image:c.card_images[0]?.id}));
 if(url===setsUrl)sets=setSchema.array().parse(data);
 if(url===productListUrl(3,'singles'))singles=z.object({products:namedSingleSchema.array()}).parse(data).products;
 if(url===productListUrl(3)){sealedNames=(data as {products:({categoryName:string}&SealedName)[]}).products.filter(p=>yugioh.manifest.sealedCategories.map[p.categoryName]);expectedSealed=sealedNames.length;}
 return data;
 }})){
 if(r.type==='set')setCount++;
 if(r.type==='card'){cardCount++;const token=r.setKey.externalId+'|'+r.number;if(numbers.has(token))duplicateNumbers++;numbers.add(token);identities.add(r.sourceKeys.find(k=>k.source==='cardmarket')!.externalId);if(r.imageRef)images++;
 const p=r.sourceKeys.find(k=>k.source==='ygoprodeck');const s=stats(r.setKey.externalId);s.cards++;if(!r.number.startsWith('CM'))s.proved++;else s.open++;if(p){printOwners.set(p.externalId,(printOwners.get(p.externalId)??0)+1);}
 }
 if(r.type==='sealed'){sealed++;if(r.setKey)stats(r.setKey.externalId).sealed++;}
 }
 const {mappings,expansions}=snapshot;const resolved=resolvePrints(singles,cards,sets,mappings,expansions,()=>{},regionalExpansions(sealedNames));
 const claims=new Map<string,number>();for(const r of resolved.values())if(r.print)claims.set(printKey(r.print),(claims.get(printKey(r.print))??0)+1);
 const byName=new Map<string,Card[]>();for(const c of cards){const n=normalizeName(c.name);const cs=byName.get(n)??[];cs.push(c);byName.set(n,cs);}
 const groups=new Map<string,Single[]>();for(const p of singles){const exp=p.idExpansion??'0';const ps=groups.get(exp)??[];ps.push(p);groups.set(exp,ps);}
 const ambiguous=[...groups].filter(([,ps])=>!inferExpansion(ps,byName)).map(([exp])=>exp);
 const toolResolved=ambiguous.filter(exp=>{const d=expansions.get(exp);return typeof d==='object'&&d.setName;}).length;
 const review=(await readFile(new URL('../modules/games/yugioh/mapping/review.jsonl',import.meta.url),'utf8')).trim().split('\n').filter(Boolean).map(line=>JSON.parse(line) as {reason:string;ids:string[]});
 const decidedPrefix=(exp:string|undefined)=>{const d=expansions.get(exp??'0');return typeof d==='object'?d.prefix:null;};
 const printPrefixContradictions=singles.filter(p=>{const print=resolved.get(p.idProduct)?.print;return print&&prefix(print.set_code)!==decidedPrefix(p.idExpansion);}).length;
 const setCodeAmbiguous=new Set(review.filter(r=>r.reason==='set-code-ambiguous').flatMap(r=>r.ids));const setCodeAmbiguousWithPrint=[...setCodeAmbiguous].filter(id=>resolved.get(id)?.print).length;
 const guideFile=(await readdir(join(resolve(work),'guides'))).filter(n=>/^\d{4}-\d{2}-\d{2}\.json$/.test(n)).sort().at(-1)!;
 const guide=JSON.parse(await readFile(join(resolve(work),'guides',guideFile),'utf8')) as {createdAt:string;priceGuides:{idProduct:number;trend:number|null;'trend-foil':number|null}[]};
 const prices=new Map(guide.priceGuides.map(p=>[String(p.idProduct),p]));
 const pools={rule1:singles.filter(p=>resolved.get(p.idProduct)?.rule===1),rule2:singles.filter(p=>resolved.get(p.idProduct)?.rule===2||mappings.get(p.idProduct)?.via==='exclusion'),price:singles.filter(p=>mappings.get(p.idProduct)?.via==='price'&&resolved.get(p.idProduct)?.print)};
 const seedArg=process.argv.indexOf('--seed');const seed=seedArg<0?'TCG-9-2026-11-14-':process.argv[seedArg+1];if(!seed)throw Error('Missing seed');
 const samples=Object.fromEntries(Object.entries(pools).map(([rule,ps])=>[rule,ps.sort((a,b)=>createHash('sha256').update(seed+a.idProduct).digest('hex').localeCompare(createHash('sha256').update(seed+b.idProduct).digest('hex'))).slice(0,20).map(p=>({idProduct:p.idProduct,idExpansion:p.idExpansion,name:p.name,setName:resolved.get(p.idProduct)?.setName,print:resolved.get(p.idProduct)?.print?{...resolved.get(p.idProduct)!.print!,set_rarity:resolved.get(p.idProduct)!.rarity!}:undefined,infoRarity:resolved.get(p.idProduct)?.print?.set_rarity}))]));
 const summary={recordedAt:new Date().toISOString(),seed,ygoCards:cards.length,ygoPrints:cards.reduce((n,c)=>n+c.card_sets.length,0),maxRSS:process.resourceUsage().maxRSS,heapUsed:process.memoryUsage().heapUsed,guideCreatedAt:guide.createdAt,sets:setCount,cards:cardCount,expectedCards:singles.length,uniqueProducts:identities.size,sealed,expectedSealed,images,
 setsWithYgo:new Set(singles.filter(p=>{const r=resolved.get(p.idProduct);return r?.print||r?.candidates.length;}).map(p=>p.idExpansion)).size,
 rules:Object.fromEntries([0,1,2,3].map(rule=>[String(rule),[...resolved.values()].filter(r=>r.rule===rule).length])),via:Object.fromEntries(['price','exclusion','manual'].map(v=>[v,[...mappings.values()].filter(m=>m.via===v).length])),
 proved:[...resolved.values()].filter(r=>r.print).length,expansions:{ambiguous:ambiguous.length,toolResolved,ambiguousRemaining:ambiguous.length-toolResolved,totalOpen:[...groups].filter(([exp])=>{const d=expansions.get(exp);return typeof d!=='object'||!d.setName;}).length,prefixContradictions:review.filter(r=>r.reason==='expansion-prefix-conflict').length},printPrefixContradictions,setCodeAmbiguousWithPrint,review:review.length,contestedPrintingKeys:[...claims.values()].filter(n=>n>1).length,duplicateNumbers,priced:singles.filter(p=>(prices.get(p.idProduct)?.trend??0)>0).length,duplicatePrintingKeys:[...printOwners.values()].filter(n=>n>1).length,
 rarityConflicts:review.filter(r=>r.reason==='rarity-conflict').length,unknownRarityRows:review.filter(r=>r.reason==='unknown-rarity').length,rarityKnown:[...resolved.values()].filter(r=>r.rarity).length,fixedCases:['843226','692177','720684','583818','253178','750980','607537'].map(id=>{const p=singles.find(p=>p.idProduct===id)!;const r=resolved.get(id);return {...p,print:r?.print?{...r.print,set_rarity:r.rarity!}:null,infoRarity:r?.print?.set_rarity,decision:expansions.get(p.idExpansion!)};}),probeSet:[...setStats].find(([,s])=>s.proved&&s.open&&s.sealed)?.[0],samples,
 foilDiagnostic:singles.filter(p=>resolved.get(p.idProduct)?.print).filter(p=>{const q=prices.get(p.idProduct);return (q?.trend??0)>0&&(q?.['trend-foil']??0)>0;}).slice(0,10).map(p=>({idProduct:p.idProduct,number:resolved.get(p.idProduct)?.print?.set_code,foilToTrendRatio:Math.round(prices.get(p.idProduct)!['trend-foil']!/prices.get(p.idProduct)!.trend!*1000)/1000}))};
 await writeFile(output,JSON.stringify(summary,null,2)+'\n');console.log(JSON.stringify({...summary,samples:undefined,foilDiagnostic:undefined}));
 for(const [id,expected] of [['843226','BLMM'],['692177','SD30'],['720684','EE2'],['583818','BIP']]){const p=resolved.get(id)?.print;if(p)assert.equal(prefix(p.set_code),expected,'Fixed regional counterexample '+id);}
 for(const id of ['253178','750980','607537'])assert.equal(resolved.get(id)?.print,undefined,'Fixed prefix counterexample '+id);
 assert.equal(printPrefixContradictions,0,'Emitted prints must carry the decided expansion prefix');assert.equal(setCodeAmbiguousWithPrint,0,'Set-code-ambiguous products stay open');
 if(resolved.get('843226')?.print)assert.equal(resolved.get('843226')?.rarity,'Ultra Rare','Fixed rarity counterexample 843226');
 assert.equal(cardCount,singles.length,'Card completeness');assert.equal(identities.size,singles.length,'Unique Cardmarket products');assert.equal(sealed,expectedSealed,'Sealed completeness');assert.equal(duplicateNumbers,0,'Print numbers must be unique per set');
}
void main().catch(e=>{console.error(e);process.exitCode=1;});
