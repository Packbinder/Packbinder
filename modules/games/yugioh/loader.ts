import {createReadStream} from 'node:fs';
import {createInterface} from 'node:readline';
import {z} from 'zod';
import type {GameModule} from '../../../src/core/modules/game-module';
import {canonicalHash,type CatalogRecord} from '../../../src/core/catalog/records';
import {externalId,readNamedSingles,readProductList,productListUrl,productListSchema,namedSingleSchema,productSchema} from '../../sources/cardmarket/product-list';
import {manifest} from './manifest';
import {knownRarities} from './rarities';
import {normalizeName} from './names';
export const infoUrl='https://db.ygoprodeck.com/api/v7/cardinfo.php';
export const setsUrl='https://db.ygoprodeck.com/api/v7/cardsets.php';
export const printSchema=z.object({set_name:z.string(),set_code:z.string(),set_rarity:z.string(),set_rarity_code:z.string()});
export const cardSchema=z.object({id:externalId,name:z.string(),card_sets:printSchema.array().default([]),card_images:z.array(z.object({id:externalId})).default([])});
export const setSchema=z.object({set_name:z.string(),set_code:z.string(),tcg_date:z.string().optional()});
export type Print=z.infer<typeof printSchema>;
export type Card={id:string;name:string;card_sets:Print[];image?:string};
export type Single=z.infer<typeof namedSingleSchema>;
export type Mapping={idProduct:string;setCode:string|null;rarity?:string;rarityCode?:string;priceRarity?:string;via:'manual'|'price'|'exclusion'};
export type ExpansionDecision={name:string;setName:string|null;prefix:string|null;via:'price';votes?:number;total?:number};
export type Expansion=string|ExpansionDecision;
export const prefix=(code:string)=>code.replace(/-.*/, '').toUpperCase();
export type Resolution={card?:Card;print?:Print;rarity?:string;candidates:Print[];setName?:string;releaseDate?:string;rule:0|1|2|3};
export const printKey=(p:Print)=>p.set_code+'|'+p.set_rarity_code;
export async function readMapping(file:URL|string=new URL('./mapping/prints.jsonl',import.meta.url)){
 const mappings=new Map<string,Mapping>();const expansions=new Map<string,Expansion>();
 const input=createReadStream(file,{encoding:'utf8'});const lines=createInterface({input,crlfDelay:Infinity});
 try{for await(const line of lines){if(!line.trim())continue;const row=JSON.parse(line);if(row.expansion!==undefined){const name=z.string().parse(row.name);expansions.set(String(row.expansion),row.via==='price'?{name,setName:z.string().nullable().parse(row.setName),prefix:z.string().nullable().parse(row.prefix),via:'price'}:name);continue;}
 const m=z.object({idProduct:externalId,setCode:z.string().nullable(),rarity:z.string().optional(),rarityCode:z.string().optional(),priceRarity:z.string().optional(),via:z.enum(['manual','price','exclusion'])}).parse(row);
 if(mappings.get(m.idProduct)?.via!=='manual')mappings.set(m.idProduct,m);
 }}finally{lines.close();input.destroy();}return {mappings,expansions};
}
export type SealedName={idExpansion?:string;name:string};
export const regionalExpansions=(sealed:SealedName[])=>new Set(sealed.filter(p=>/\b(Japanese|Asian|Korean|OCG)\b/i.test(p.name)).flatMap(p=>p.idExpansion?[p.idExpansion]:[]));
export function inferExpansion(products:Single[],cardsByName:Map<string,Card[]>){
 const names=new Set(products.map(p=>normalizeName(p.name)));const scores=new Map<string,number>();
 for(const n of names){const candidates=new Set((cardsByName.get(n)??[]).flatMap(c=>c.card_sets.map(p=>p.set_name)));for(const sn of candidates)scores.set(sn,(scores.get(sn)??0)+1);}
 const ranked=[...scores].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]));
 return ranked[0]&&ranked[0][1]/names.size>=.6&&(!ranked[1]||ranked[1][1]<.9*ranked[0][1])?ranked[0][0]:undefined;
}
export function resolvePrints(singles:Single[],cards:Card[],sets:z.infer<typeof setSchema>[],mappings:Map<string,Mapping>,expansions:Map<string,Expansion>,log:(s:string)=>void,excluded:ReadonlySet<string>=new Set()){
 const byName=new Map<string,Card[]>();
 for(const c of cards){const n=normalizeName(c.name);const list=byName.get(n)??[];list.push(c);byName.set(n,list);}
 const groups=new Map<string,Single[]>();for(const s of singles){const list=groups.get(s.idExpansion??'0')??[];list.push(s);groups.set(s.idExpansion??'0',list);}
 const result=new Map<string,Resolution>();
 for(const [exp,products] of groups){
 const decision=expansions.get(exp);const setName=!excluded.has(exp)&&typeof decision==='object'?decision.setName??undefined:undefined;
 const releaseDate=sets.find(s=>s.set_name===setName)?.tcg_date;
 // Rules 1 and 2 only infer prints that carry the prefix the expansion decision was confirmed with.
 const decided=typeof decision==='object'?decision.prefix:null;const fits=(q:Print)=>!!decided&&prefix(q.set_code)===decided;
 const nameGroups=new Map<string,Single[]>();for(const p of products){const n=normalizeName(p.name);const list=nameGroups.get(n)??[];list.push(p);nameGroups.set(n,list);}
 for(const [n,ps] of nameGroups){
 const cs=byName.get(n)??[];const card=cs.length===1?cs[0]:undefined;
 const candidates=[...new Map(cs.flatMap(c=>c.card_sets).filter(p=>p.set_name===setName).map(p=>[printKey(p),p])).values()];
 const claimed=new Set<string>();const blocked=new Set<string>();
 for(const p of ps){const r:Resolution={card,candidates,setName,releaseDate,rule:3};result.set(p.idProduct,r);const m=mappings.get(p.idProduct);if(m?.priceRarity&&setName&&!excluded.has(exp))r.rarity=m.priceRarity;if(!m||excluded.has(exp))continue;
 // setCode null keeps a print open: manually, or because the tool found no unique print for its price evidence.
 if(m.setCode===null){blocked.add(p.idProduct);continue;}
 const found=cs.flatMap(c=>c.card_sets).filter(q=>q.set_code===m.setCode&&q.set_rarity===m.rarity&&(m.via==='manual'||q.set_name===setName));
 const matches=[...new Map(found.map(q=>[printKey(q),q])).values()];
 if(matches.length===1&&(m.priceRarity||knownRarities.has(matches[0].set_rarity))&&!claimed.has(printKey(matches[0]))){r.print=matches[0];r.rarity=m.priceRarity??matches[0].set_rarity;r.rule=0;claimed.add(printKey(matches[0]));}else log(JSON.stringify({staleMapping:1}));
 }
 const remaining=ps.filter(p=>!result.get(p.idProduct)!.print&&!blocked.has(p.idProduct));const available=candidates.filter(p=>!claimed.has(printKey(p)));
 if(ps.length===1&&candidates.length===1&&remaining.length===1&&fits(candidates[0])){const r=result.get(ps[0].idProduct)!;if(r.rarity||knownRarities.has(candidates[0].set_rarity))Object.assign(r,{print:candidates[0],rarity:r.rarity??candidates[0].set_rarity,rule:1});}
 else if(ps.length===candidates.length&&remaining.length===1&&available.length===1&&claimed.size===ps.length-1&&fits(available[0])){const r=result.get(remaining[0].idProduct)!;if(r.rarity||knownRarities.has(available[0].set_rarity))Object.assign(r,{print:available[0],rarity:r.rarity??available[0].set_rarity,rule:2});}
 }
 }
 return result;
}
export function createYugioh(mapping?:{mappings:Map<string,Mapping>;expansions:Map<string,Expansion>}):GameModule{return {manifest,
 probeList:[{source:'ygoprodeck',url:infoUrl,schema:z.object({data:cardSchema.array()})},{source:'ygoprodeck',url:setsUrl,schema:setSchema.array()},
 {source:'cardmarket',url:productListUrl(3,'singles'),schema:productListSchema.extend({products:namedSingleSchema.array()})},{source:'cardmarket',url:productListUrl(3),schema:productListSchema.extend({products:productSchema.array()})}],
 async *load(ctx):AsyncGenerator<CatalogRecord>{
 ctx.signal.throwIfAborted();const singles=await readNamedSingles(ctx,3);const sealed=await readProductList(ctx,3);
 const cards=z.object({data:cardSchema.array()}).parse(await ctx.fetchJson('ygoprodeck',infoUrl)).data.map(c=>({id:c.id,name:c.name,card_sets:c.card_sets,image:c.card_images[0]?.id}));
 const sets=setSchema.array().parse(await ctx.fetchJson('ygoprodeck',setsUrl));const {mappings,expansions}=mapping??await readMapping();
 const resolved=resolvePrints(singles,cards,sets,mappings,expansions,ctx.log,regionalExpansions(sealed.filter(p=>manifest.sealedCategories.map[p.categoryName])));
 const owners=new Map<string,number>();for(const r of resolved.values())if(r.print)owners.set(printKey(r.print),(owners.get(printKey(r.print))??0)+1);
 const groups=new Map<string,Single[]>();
 for(const s of singles){const exp=s.idExpansion??'0';const list=groups.get(exp)??[];list.push(s);groups.set(exp,list);}
 const refresh=new Set((await ctx.known.setsToRefresh(10)).filter(k=>k.source==='cardmarket').map(k=>k.externalId));
 const key=(externalId:string)=>({source:'cardmarket',externalId});ctx.budget?.plan([...groups.keys()].map(key));
 for(const [exp,ps] of groups){const setKey=key(exp);if(ctx.budget&&!ctx.budget.start(setKey))continue;ctx.signal.throwIfAborted();
 const first=resolved.get(ps[0].idProduct)!;const detailHash=canonicalHash(ps.map(p=>{const r=resolved.get(p.idProduct)!;return {p,r,uniqueKey:!!r.print&&owners.get(printKey(r.print))===1};}));const previous=await ctx.known.setState(setKey);
 yield {type:'set',keys:[setKey],code:'CM'+exp,nameEn:(typeof expansions.get(exp)==='string'?expansions.get(exp) as string:(expansions.get(exp) as ExpansionDecision|undefined)?.name)??first.setName??'Cardmarket '+exp,releaseDate:first.releaseDate,itemCount:ps.length,detailHash,origin:{keys:'cardmarket',code:'packbinder',nameEn:'ygoprodeck',releaseDate:'ygoprodeck'}};
 if(previous?.status==='complete'&&previous.itemCount===ps.length&&previous.detailHash===detailHash&&!refresh.has(exp)){ctx.budget?.finish(setKey);continue;}
 const counts=new Map<string,number>();for(const p of ps){const code=resolved.get(p.idProduct)?.print?.set_code;if(code)counts.set(code,(counts.get(code)??0)+1);}
 let open=0;for(const p of ps){ctx.signal.throwIfAborted();const r=resolved.get(p.idProduct)!;const print=r.print;if(!print)open++;
 const number=print?print.set_code+((counts.get(print.set_code)??0)>1?'·'+print.set_rarity_code.replace(/[()]/g,''):''):'CM'+p.idProduct;
 const candidates=[...new Set(r.candidates.filter(p=>knownRarities.has(p.set_rarity)).map(p=>p.set_rarity))].sort().slice(0,3);const rarity=r.rarity??'?'+(candidates.length?' '+candidates.join(' / '):'');
 yield {type:'card',setKey,number,nameEn:p.name.replaceAll('""','"'),rarity,variants:['normal'],...(r.card?.image?{imageRef:r.card.image}:{}),
 sourceKeys:[key(p.idProduct),...(print&&owners.get(printKey(print))===1?[{source:'ygoprodeck',externalId:printKey(print)}]:[])],priceKeys:[{variant:'normal',source:'cardmarket',field:'trend',externalId:p.idProduct}],
 origin:{keys:'cardmarket',setKey:'packbinder',number:print?'ygoprodeck':'cardmarket',nameEn:'cardmarket',rarity:'ygoprodeck',variants:'packbinder',priceKeys:'packbinder',...(r.card?.image?{imageRef:'ygoprodeck'}:{})}};
 }ctx.log(JSON.stringify({openPrint:open}));yield {type:'set-complete',setKey};ctx.budget?.finish(setKey);
 }
 for(const p of sealed){if(!manifest.sealedCategories.map[p.categoryName])continue;const setKey=p.idExpansion&&groups.has(p.idExpansion)?key(p.idExpansion):undefined;
 yield {type:'sealed',nameEn:p.name,category:{source:'cardmarket',value:p.categoryName},keys:[key(p.idProduct)],priceKeys:[{source:'cardmarket',field:'trend',externalId:p.idProduct}],...(setKey?{setKey}:{}),origin:{nameEn:'cardmarket',keys:'cardmarket',category:'packbinder',priceKeys:'packbinder',...(setKey?{setKey:'packbinder'}:{})}};}
 },};}
export const yugioh=createYugioh();
