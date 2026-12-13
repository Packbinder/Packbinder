import { z } from 'zod';
import type { GameModule, LoaderContext } from '../../../src/core/modules/game-module';
import { canonicalHash, type CatalogRecord, type SourceKey } from '../../../src/core/catalog/records';
import { SourceFetchError } from '../../../src/core/catalog/fetch';
import { externalId, readNamedSingles, readProductList, productListUrl, productListSchema, namedSingleSchema, productSchema } from '../../sources/cardmarket/product-list';
import { manifest } from './manifest';
import { expansions } from './expansions';
import overrides from './cardmarket-overrides.json';
const key = (externalId: string): SourceKey => ({source:'netdeck',externalId});
export const pageUrl = (offset: number) => 'https://api.netdeck.gg/api/cards/cyberpunk?offset='+offset+'&limit=60';
const printingSchema = z.object({id:externalId, collector_number:z.string().min(1),set:z.object({code:z.string().min(1),name:z.string().min(1)}),rarity:z.string().min(1),language:z.enum(['en','fr'])});
const cardSchema = z.object({id:externalId,name:z.string().min(1),subname:z.string().nullish(),printings:z.array(z.unknown())});
const pageSchema = z.object({items:z.array(z.unknown()),total:z.number().int().nonnegative()});
type Print = z.infer<typeof printingSchema> & {name:string};
export const normalizeName = (s:string) => s.normalize('NFKC').replace(/[‐‑‒–—−]/g,'-');
const compareNumber = (a:Print,b:Print) => a.collector_number.localeCompare(b.collector_number,'en',{numeric:true});
export function matchSingles(prints: Print[], singles: z.infer<typeof namedSingleSchema>[], ctx: Pick<LoaderContext,'log'>, corrections: Record<string,string|null> = overrides) {
  const log=(event:string,value:unknown)=>ctx.log(JSON.stringify({[event]:value}));
  const result=new Map<string,string>(); const blocked=new Set<string>(); const claimed=new Set<string>();
  const products=new Map(singles.map(p=>[p.idProduct,p]));
  const duplicateProducts=new Set(singles.filter((p,i)=>singles.findIndex(q=>q.idProduct===p.idProduct)!==i).map(p=>p.idProduct));
  const targets=new Map<string,number>();
  for(const target of Object.values(corrections))if(target!==null)targets.set(target,(targets.get(target)??0)+1);
  for(const [id,target] of Object.entries(corrections)) {
    if(!products.has(id))continue;
    if(target===null){blocked.add(id);continue;}
    if(!prints.some(p=>p.id===target)||targets.get(target)!==1){log('invalidOverride',id);continue;}
    blocked.add(id);claimed.add(target);result.set(target,id);
  }
  const groups=new Map<string,typeof singles>();const unmapped=new Set<string>();
  for(const p of singles) {
    if(blocked.has(p.idProduct))continue;
    const code=p.idExpansion?expansions[p.idExpansion]:undefined;
    if(!code){if(!unmapped.has(p.idExpansion??'')){log('unmappedExpansion',p.idExpansion);unmapped.add(p.idExpansion??'');}continue;}
    const group=code+'\0'+normalizeName(p.name);const list=groups.get(group)??[];list.push(p);groups.set(group,list);
  }
  for(const [group,ps] of groups) {
    const [code,name]=group.split('\0');
    const candidates=prints.filter(p=>p.set.code===code&&normalizeName(p.name)===name&&!claimed.has(p.id)).sort(compareNumber);
    if(!candidates.length){log('unmatched',ps.map(p=>p.idProduct));continue;}
    if(candidates.length!==ps.length){log('ambiguous',ps.map(p=>p.idProduct));continue;}
    ps.sort((a,b)=>Number(a.idProduct)-Number(b.idProduct));
    for(let i=0;i<ps.length;i++){result.set(candidates[i].id,ps[i].idProduct);claimed.add(candidates[i].id);}
  }
  for(const [id,product] of result)if(duplicateProducts.has(product)){result.delete(id);log('duplicateProduct',product);}
  const assigned=new Set(result.values());log('skippedNoKey',singles.filter(p=>!assigned.has(p.idProduct)).length);
  return result;
}
export const cyberpunk: GameModule = {manifest,
  probeList:[
    {source:'netdeck',url:pageUrl(0),schema:pageSchema.extend({items:cardSchema.extend({printings:printingSchema.array()}).array()})},
    {source:'cardmarket',url:productListUrl(23,'singles'),schema:productListSchema.extend({products:namedSingleSchema.array()})},
    {source:'cardmarket',url:productListUrl(23),schema:productListSchema.extend({products:productSchema.array()})},
  ],
  async *load(ctx): AsyncGenerator<CatalogRecord> {
    const prints:Print[]=[];let partial=false;let received=0;const seen=new Set<string>();
    const invalid=(id:unknown)=>{ctx.log(JSON.stringify({invalid:{source:'netdeck',externalId:String(id??'unknown'),reason:'schema'}}));partial=true;};
    for(let offset=0,total=1;offset<total;offset+=60) {
      ctx.signal.throwIfAborted();
      const parsed=pageSchema.safeParse(await ctx.fetchJson('netdeck',pageUrl(offset)));
      if(!parsed.success)throw new SourceFetchError('netdeck',pageUrl(offset),200,'Ungültiges Katalogformat');
      total=parsed.data.total;received+=parsed.data.items.length;
      for(const raw of parsed.data.items) {
        const c=cardSchema.safeParse(raw);
        if(!c.success){invalid((raw as {id?:unknown}|null)?.id);continue;}
        if(seen.has(c.data.id)){partial=true;continue;}seen.add(c.data.id);
        for(const rawPrint of c.data.printings) {
          const p=printingSchema.safeParse(rawPrint);
          if(!p.success){invalid((rawPrint as {id?:unknown}|null)?.id);continue;}
          if(p.data.language==='en')prints.push({...p.data,name:c.data.name+(c.data.subname?' - '+c.data.subname:'')});
        }
      }
      if(!parsed.data.items.length){partial=true;break;}
      if(offset+60>=total && received<total)partial=true;
    }
    if(partial)ctx.log(JSON.stringify({partial:1}));
    const mapping=matchSingles(prints,await readNamedSingles(ctx,23),ctx);
    const groups=new Map<string,Print[]>();
    for(const p of prints){const list=groups.get(p.set.code)??[];list.push(p);groups.set(p.set.code,list);}
    const refresh=new Set((await ctx.known.setsToRefresh(10)).filter(k=>k.source==='netdeck').map(k=>k.externalId));
    ctx.budget?.plan([...groups.keys()].map(key));
    for(const [code,cards] of groups) {
      const setKey=key(code);if(ctx.budget&&!ctx.budget.start(setKey))continue;
      ctx.signal.throwIfAborted();
      // Include mapping so a corrected override refreshes otherwise unchanged source data.
      const detailHash=canonicalHash(cards.map(p=>({...p,cm:mapping.get(p.id)})));const previous=await ctx.known.setState(setKey);
      yield {type:'set',keys:[setKey],code,nameEn:cards[0].set.name,itemCount:cards.length,detailHash,origin:{keys:'netdeck',code:'netdeck',nameEn:'netdeck'}};
      if(!partial&&previous?.status==='complete'&&previous.itemCount===cards.length&&previous.detailHash===detailHash&&!refresh.has(code)){ctx.budget?.finish(setKey);continue;}
      for(const p of cards) {
        ctx.signal.throwIfAborted();const cm=mapping.get(p.id);
        yield {type:'card',setKey,number:p.collector_number,nameEn:p.name,rarity:p.rarity,variants:['normal'],
          sourceKeys:[key(p.id),...(cm?[{source:'cardmarket',externalId:cm}]:[])],
          priceKeys:cm?manifest.priceKeys.normal.map(rule=>({...rule,variant:'normal',externalId:cm})):[],
          origin:{keys:'netdeck',setKey:'packbinder',priceKeys:'packbinder',number:'netdeck',nameEn:'netdeck',rarity:'netdeck',variants:'netdeck'}};
      }
      if(!partial)yield {type:'set-complete',setKey};
    }
    for(const p of await readProductList(ctx,23)) {
      ctx.signal.throwIfAborted();if(!manifest.sealedCategories.map[p.categoryName]){ctx.log(JSON.stringify({skippedCategory:1}));continue;}
      const code=p.idExpansion?expansions[p.idExpansion]:undefined;
      yield {type:'sealed',nameEn:p.name,category:{source:'cardmarket',value:p.categoryName},keys:[{source:'cardmarket',externalId:p.idProduct}],
        priceKeys:manifest.sealedPriceKeys.map(rule=>({...rule,externalId:p.idProduct})),...(code&&groups.has(code)?{setKey:key(code)}:{}),
        origin:{nameEn:'cardmarket',keys:'cardmarket',category:'packbinder',priceKeys:'packbinder',...(code&&groups.has(code)?{setKey:'packbinder'}:{})}};
    }
  },
};
