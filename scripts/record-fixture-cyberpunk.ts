import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createSourceFetcher } from '../src/core/catalog/fetch';
import { netdeck } from '../modules/sources/netdeck';
import { cardmarket } from '../modules/sources/cardmarket';
import { syntheticGuide } from '../modules/sources/cardmarket/price-guide';
type Printing = { id: string; collector_number: string; set: {code: string; name: string}; rarity: string; language: string };
type Card = { id: string; name: string; subname?: string | null; card_type: string; rarity: string; printings: Printing[] };
async function main() {
  const f = createSourceFetcher({ sources: [netdeck, cardmarket], cacheDir: '/tmp/tcg9-recorder-cache', version: '0.1.0', signal: new AbortController().signal });
  const items: Card[] = [];
  for (let offset = 0, total = 1; offset < total; offset += 60) {
    const page = await f.fetchJson('netdeck', 'https://api.netdeck.gg/api/cards/cyberpunk?offset='+offset+'&limit=60') as { items: Card[]; total: number };
    total = page.total; items.push(...page.items);
  }
  // Explicit cases; fail if upstream changes rather than silently losing coverage.
  const pair = items.find(c => c.printings.some(p => p.language === 'fr') && c.printings.filter(p => p.set.code === 'welcometonightcityretail' && p.language === 'en').length === 2);
  const unique = items.find(c => c !== pair && c.printings.filter(p => p.set.code === 'welcometonightcityretail' && p.language === 'en').length === 1);
  if (!pair || !unique) throw Error('Update explicit fixture selection');
  const selected = [pair, unique];
  const safe = selected.map((c,i) => ({
    id:c.id, name:'Synthetic Card '+i, subname:'Synthetic Subtitle', card_type:'Synthetic Unit', rarity:'Synthetic Rare',
    printings:c.printings.filter(p=>['welcometonightcityretail','welcometonightcitybeta','welcometonightcityretail-fr'].includes(p.set.code)).map(p=>({
      id:p.id, collector_number:p.collector_number, set:{code:p.set.code,name:'Synthetic Set '+p.set.code}, rarity:p.rarity.includes('Iconic')?'Synthetic Iconic':'Synthetic Rare', language:p.language,
    })),
  }));
  const responses: Record<string, unknown> = {};
  safe.forEach((c,i)=>{responses['https://api.netdeck.gg/api/cards/cyberpunk?offset='+i*60+'&limit=60']={items:[c],total:61,offset:i*60,limit:60};});
  const categories: string[] = [];
  for(const kind of ['singles','nonsingles']) {
    const url='https://downloads.s3.cardmarket.com/productCatalog/productList/products_'+kind+'_23.json';
    const raw=await f.fetchJson('cardmarket',url) as {products:{idProduct:number;idExpansion:number;name:string;categoryName?:string}[]};
    const chosen=new Map<number,typeof raw.products[number]>();
    if(kind==='singles') for(const c of selected) for(const p of raw.products) if(p.name===c.name+(c.subname?' - '+c.subname:'') && [6761,6714].includes(p.idExpansion)) chosen.set(p.idProduct,p);
    else { /* singles filled above */ }
    if(kind==='nonsingles') for(const p of raw.products) {if(!categories.includes(p.categoryName!)){categories.push(p.categoryName!);chosen.set(p.idProduct,p);}}
    for(const p of raw.products){if(chosen.size>=30)break;chosen.set(p.idProduct,p);}
    responses[url]={products:[...chosen.values()].slice(0,30).map((p,i)=>{
      const c=selected.find(c=>p.name===c.name+(c.subname?' - '+c.subname:''));
      return {idProduct:p.idProduct,idExpansion:p.idExpansion,name:kind==='singles'&&c?'Synthetic Card '+selected.indexOf(c)+' - Synthetic Subtitle':'Synthetic '+kind+' '+i,...(kind==='nonsingles'?{categoryName:'Synthetic Category '+categories.indexOf(p.categoryName!)}:{})};
    })};
  }
  const dir=resolve('modules/games/cyberpunk/fixtures');await mkdir(dir,{recursive:true});
  await writeFile(resolve(dir,'responses.json'),JSON.stringify(responses,null,2)+'\n');
  await writeFile(resolve(dir,'recording.json'),JSON.stringify({recordedAt:new Date().toISOString(),categories,synthetic:'Only IDs and structural fields retained; all names authored. Pagination deliberately split. Missing/unmapped cases injected in loader tests.'},null,2)+'\n');
  const guide=await f.fetchJson('cardmarket','https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_23.json') as Parameters<typeof syntheticGuide>[0];
  await writeFile('modules/sources/cardmarket/fixtures/prices/cyberpunk.json',JSON.stringify(syntheticGuide({...guide,priceGuides:guide.priceGuides.slice(0,30)}),null,2)+'\n');
}
void main().catch(e=>{console.error(e);process.exitCode=1;});
