// Live measurement, never imported by tests. Only public source data; no production instance.
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { cyberpunk } from '../modules/games/cyberpunk/loader';
import { sources } from '../modules/sources';
import { createSourceFetcher } from '../src/core/catalog/fetch';
import type { CatalogRecord } from '../src/core/catalog/records';
async function main() {
 const folder=await mkdtemp(join(tmpdir(),'cyberpunk-measure-'));
 try {
 const signal=new AbortController().signal;const logs:Record<string,unknown>[]=[];const records:CatalogRecord[]=[];
 const f=createSourceFetcher({sources,cacheDir:folder,version:'0.1.0',signal});
 for await(const row of cyberpunk.load({fetchJson:f.fetchJson,known:{setState:async()=>null,setsToRefresh:async()=>[]},signal,log:s=>logs.push(JSON.parse(s))}))records.push(row);
 const guide=await f.fetchJson('cardmarket','https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_23.json') as {createdAt:string;priceGuides:{idProduct:number;trend:number|null;'trend-foil':number|null}[]};
 const prices=new Map(guide.priceGuides.map(p=>[String(p.idProduct),p]));
 const cards=records.filter(r=>r.type==='card');const groups=new Map<string,typeof cards>();
 for(const c of cards.filter(c=>c.priceKeys.length)){
  const token=c.setKey.externalId+'\0'+c.nameEn;const list=groups.get(token)??[];list.push(c);groups.set(token,list);
 }
 const pairs=[...groups].filter(([,cs])=>cs.length>1).map(([token,cs])=>{
  cs.sort((a,b)=>a.number.localeCompare(b.number,'en',{numeric:true}));
  const rows=cs.map(c=>{const id=c.priceKeys[0].externalId;return {idProduct:id,printing:c.sourceKeys[0].externalId,number:c.number,rarity:c.rarity,trend:prices.get(id)?.trend??null,trendFoil:prices.get(id)?.['trend-foil']??null};});
  const ordered=(field:'trend'|'trendFoil')=>rows.every(r=>r[field]!==null&&r[field]!>0)?(rows.every((r,i)=>i===0||r.rarity===rows[i-1].rarity||r[field]!>=rows[i-1][field]!)?'consistent':'counterexample'):'not comparable';
  return {set:token.split('\0')[0],rows,trend:ordered('trend'),foilDiagnostic:ordered('trendFoil')};
 });
 const summary={recordedAt:new Date().toISOString(),guideCreatedAt:guide.createdAt,sets:records.filter(r=>r.type==='set').length,cards:cards.length,sealed:records.filter(r=>r.type==='sealed').length,mapped:cards.filter(c=>c.priceKeys.length).length,
  skippedNoKey:logs.reduce((n,l)=>n+Number(l.skippedNoKey??0),0),unmappedExpansion:logs.filter(l=>l.unmappedExpansion!==undefined),ambiguous:logs.filter(l=>l.ambiguous!==undefined),unmatched:logs.filter(l=>l.unmatched!==undefined),
  groups:pairs.length,trendComparable:pairs.filter(p=>p.trend!=='not comparable').length,foilDiagnosticComparable:pairs.filter(p=>p.foilDiagnostic!=='not comparable').length,foilDiagnosticCounterexamples:pairs.filter(p=>p.foilDiagnostic==='counterexample').length,pairs};
 assert.equal(logs.some(l=>l.partial),false,'Incomplete catalog cannot be measured as complete');
 assert.equal(new Set(cards.flatMap(c=>c.priceKeys.map(p=>p.externalId))).size,summary.mapped,'Duplicate Cardmarket assignment');
 const output=process.argv[2];if(!output)throw Error('Usage: tsx scripts/measure-cyberpunk.ts <output.json>');
 await writeFile(output,JSON.stringify(summary,null,2)+'\n');console.log(JSON.stringify({...summary,pairs:undefined}));
 }finally{await rm(folder,{recursive:true,force:true});}
}
void main().catch(e=>{console.error(e);process.exitCode=1;});
