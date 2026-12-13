// Public IDs, authored names and relationships: explicit deterministic matching scenarios.
import {mkdir,writeFile} from 'node:fs/promises';
import {createSourceFetcher} from '../src/core/catalog/fetch';
import {sources} from '../modules/sources';
import {syntheticGuide} from '../modules/sources/cardmarket/price-guide';
type Print={set_name:string;set_code:string;set_rarity:string;set_rarity_code:string};
type Card={id:number;name:string;card_sets?:Print[];card_images:{id:number}[]};
type Product={idProduct:number;idExpansion:number;name:string;categoryName?:string};
async function main(){
 const f=createSourceFetcher({sources,cacheDir:`${process.env.HOME}/.cache/pb-yugioh-fixtures`,version:'0.1.0',signal:new AbortController().signal});
 const info=await f.fetchJson('ygoprodeck','https://db.ygoprodeck.com/api/v7/cardinfo.php') as {data:Card[]};
 const cm=await f.fetchJson('cardmarket','https://downloads.s3.cardmarket.com/productCatalog/productList/products_singles_3.json') as {products:Product[]};
 const named=new Map<string,Product[]>();for(const p of cm.products){const n=p.name.replaceAll('""','"');const ps=named.get(n)??[];ps.push(p);named.set(n,ps);}
 const chosen:{card:Card;prints:Print[];products:Product[];kind:string}[]=[];const used=new Set<number>();
 const unique=info.data.find(c=>c.card_sets?.length===1&&named.has(c.name));if(!unique)throw Error('Missing unique fixture case');
 chosen.push({card:unique,prints:unique.card_sets!,products:named.get(unique.name)!.slice(0,1),kind:'unique'});used.add(unique.id);
 for(const [kind,count] of [['mapped',2],['open',2],['exclusion',3]] as const){
 let found=false;for(const c of info.data){if(used.has(c.id)||(named.get(c.name)?.length??0)<count)continue;
 const groups=new Map<string,Print[]>();for(const p of c.card_sets??[]){const k=p.set_name+'|'+p.set_code;const ps=groups.get(k)??[];if(!ps.some(q=>q.set_rarity_code===p.set_rarity_code))ps.push(p);groups.set(k,ps);}
 const prints=[...groups.values()].find(ps=>ps.length>=count);if(!prints)continue;
 chosen.push({card:c,prints:prints.slice(0,count),products:named.get(c.name)!.slice(0,count),kind});used.add(c.id);found=true;break;
 }if(!found)throw Error('Missing multi-rarity fixture case');}
 const expansion=chosen[0].products[0].idExpansion;
 const usedProducts=new Set(chosen.flatMap(c=>c.products.map(p=>p.idProduct)));
 const unknown=cm.products.find(p=>!usedProducts.has(p.idProduct)&&p.idExpansion!==expansion)!;
 const cases:Record<string,string[]>={};const mappings:{idProduct:string;setCode:string;rarity:string;rarityCode:string;via:'manual'}[]=[];
 const data=chosen.map((c,i)=>({id:c.card.id,name:`Synthetic Card ${i}`,card_sets:c.prints.map((p,j)=>({...p,set_name:'Synthetic Set',set_rarity:['Common','Ultra Rare','Secret Rare'][j]})),card_images:[{id:c.card.card_images[0].id}]}));
 const products=chosen.flatMap((c,i)=>{cases[c.kind]=c.products.map(p=>String(p.idProduct));
 if(c.kind==='mapped'||c.kind==='exclusion')for(let j=0;j<c.products.length-1;j++){const p=data[i].card_sets[j];mappings.push({idProduct:String(c.products[j].idProduct),setCode:p.set_code,rarity:p.set_rarity,rarityCode:p.set_rarity_code,via:'manual'});}
 return c.products.map(p=>({idProduct:p.idProduct,idExpansion:expansion,name:`Synthetic Card ${i}`}));});
 cases.unknown=[String(unknown.idProduct)];products.push({idProduct:unknown.idProduct,idExpansion:unknown.idExpansion,name:'Synthetic Unknown'});
 const sealed=await f.fetchJson('cardmarket','https://downloads.s3.cardmarket.com/productCatalog/productList/products_nonsingles_3.json') as {products:Product[]};
 const categories=[...new Set(sealed.products.map(p=>p.categoryName!))];
 const responses={
 'https://db.ygoprodeck.com/api/v7/cardinfo.php':{data},
 'https://db.ygoprodeck.com/api/v7/cardsets.php':[{set_name:'Synthetic Set',set_code:data[0].card_sets[0].set_code.split('-')[0],num_of_cards:8,tcg_date:'2020-01-01'}],
 'https://downloads.s3.cardmarket.com/productCatalog/productList/products_singles_3.json':{products},
 'https://downloads.s3.cardmarket.com/productCatalog/productList/products_nonsingles_3.json':{products:categories.map((cat,i)=>{const p=sealed.products.find(p=>p.categoryName===cat)!;return {idProduct:p.idProduct,idExpansion:expansion,name:`Synthetic Product ${i}`,categoryName:`Synthetic Category ${i}`};})},
 };
 await mkdir('modules/games/yugioh/fixtures',{recursive:true});
 await writeFile('modules/games/yugioh/fixtures/responses.json',JSON.stringify(responses,null,2)+'\n');
 await writeFile('modules/games/yugioh/fixtures/recording.json',JSON.stringify({recordedAt:new Date().toISOString(),categories,expansion:String(expansion),cases,mappings,synthetic:'Only source IDs and print keys retained. Names, rarities and relationships authored for unique, mapped, open, exclusion, same-code rarities and unknown-expansion scenarios.'},null,2)+'\n');
 const guide=await f.fetchJson('cardmarket','https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_3.json') as Parameters<typeof syntheticGuide>[0];
 await writeFile('modules/sources/cardmarket/fixtures/prices/yugioh.json',JSON.stringify(syntheticGuide({...guide,priceGuides:guide.priceGuides.slice(0,30)}),null,2)+'\n');
}
void main().catch(e=>{console.error(e);process.exitCode=1;});
