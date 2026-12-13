// Maintenance only; the loader consumes only the resulting ID pairs.
import {matchSingles,normalizeName,printNames,printNumber,type Print} from '../loader';
import {expansions} from '../expansions';
import type {Blueprint} from './cardtrader';
export const numberKey=(value:string)=>value.trim().toLowerCase().replace(/^[a-z]+-/,'').split('/')[0].replace(/s$/,'*').replace(/\d+/g,n=>String(Number(n)));
export function guidePrice(trend:number|null,foil:number|null|undefined){
 const value=trend!==null&&trend>0?trend:foil;
 return value!=null&&value>0?value:undefined;
}
function basePrint(p:Print){
 const number=printNumber(p);const total=Number(p.publicCode.split('/')[1]);
 const n=Number(number.split('-')[1]);
 return p.rarity!=='Showcase'&&!/-SP\d/i.test(number)&&!/[a*]$/.test(number)&&!(total>0&&n>total);
}
function printOrder(p:Print){
 const number=printNumber(p);
 return [basePrint(p)?0:/\*$/.test(number)?3:/a$/.test(number)?1:2,Number(number.match(/\d+/)?.[0]??0),/a$/.test(number)?1:0];
}
function comparePrints(a:Print,b:Print){
 const an=numberKey(printNumber(a)),bn=numberKey(printNumber(b));
 if(an.replace(/[a*]$/,'')===bn.replace(/[a*]$/,'')){
 const rank=(n:string)=>n.endsWith('*')?2:n.endsWith('a')?1:0;return rank(an)-rank(bn);
 }
 const left=printOrder(a),right=printOrder(b);
 return left.map((n,i)=>n-right[i]).find(n=>n!==0)??0;
}
type Product={idProduct:string;idExpansion?:string;name:string};
export type Evidence={product:string;print:string;number:string;blueprint:number;tcgplayer:number|null;tcgNumber:string|null;via:'tcgcsv'|'price';normalPrice:number|null;specialPrice:number|null};
export function buildOverrides(input:{prints:Print[];products:Product[];blueprints:Blueprint[];tcg:Map<number,{number:string;name:string}>;prices:Map<string,number>;previous:Record<string,string|null>;expansionCodes?:Map<number,string>;trust?:'all'|'normal'}){
 const {prints,products,blueprints,tcg,prices,previous}=input;
 const automatic=matchSingles(prints,products,{log:()=>{}},{},input.trust??'all').mapping;
 const protectedProducts=new Set([...automatic.values(),...Object.keys(previous)]);
 const protectedPrints=new Set([...automatic.keys(),...Object.values(previous).filter(v=>v!==null)]);
 const existingConflicts:{product:string;reason:string}[]=[];const removed:string[]=[];
 const rejected:Record<string,number>={};const review:{product:string;reason:string}[]=[];let active='';const reject=(reason:string)=>{rejected[reason]=(rejected[reason]??0)+1;review.push({product:active,reason});};
 const links=new Map<string,Blueprint[]>();
 for(const b of blueprints)for(const id of new Set(b.card_market_ids.map(String)))links.set(id,[...links.get(id)??[],b]);
 const groups=new Map<string,Product[]>();const groupKey=(p:Product)=>(expansions[p.idExpansion??'']??'')+'\0'+normalizeName(p.name);
 for(const p of products)groups.set(groupKey(p),[...groups.get(groupKey(p))??[],p]);
 const printGroup=new Map<string,string>();
 for(const p of prints){const name=printNames(p).find(n=>groups.has(p.set.id+'\0'+normalizeName(n)));if(name)printGroup.set(p.id,p.set.id+'\0'+normalizeName(name));}
 const candidates:{p:Product;target:Print;b:Blueprint;group:string}[]=[];
 for(const p of products){
 active=p.idProduct;
 if(protectedProducts.has(p.idProduct)){
 reject('protected-product');
 const old=Object.hasOwn(previous,p.idProduct)?previous[p.idProduct]:[...automatic].find(([,id])=>id===p.idProduct)?.[0];
 const target=prints.find(q=>q.id===old);const bs=links.get(p.idProduct)??[];
 let reason:string|undefined;
 if(old&&!target)reason='missing-gallery-target';
 else if(old&&bs.length>1)reason='multiple-blueprints';
 else if(target&&bs.length===1){
 const b=bs[0],n=b.fixed_properties.collector_number;
 if(n&&(numberKey(n)!==numberKey(printNumber(target))||(input.expansionCodes&&input.expansionCodes.get(b.expansion_id??0)?.toUpperCase()!==target.set.id)))reason='number-or-set';
 else if(normalizeName(b.name).replaceAll(' - ', ', ')!==normalizeName(p.name))reason='name';
 }
 if(reason)existingConflicts.push({product:p.idProduct,reason});
 if(!Object.hasOwn(previous,p.idProduct)||previous[p.idProduct]===null||reason)continue;
 }
 if(products.filter(q=>q.idProduct===p.idProduct).length!==1){reject('duplicate-product');continue;}
 const bs=links.get(p.idProduct)??[];if(bs.length!==1){reject(bs.length?'multiple-blueprints':'no-blueprint');continue;}
 const b=bs[0];const code=expansions[p.idExpansion??''];const n=b.fixed_properties.collector_number??'';
 if(!code||b.game_id!==22||!n||(input.expansionCodes&&input.expansionCodes.get(b.expansion_id??0)?.toUpperCase()!==code)||(/^[A-Za-z]+-/.test(n)&&!n.toUpperCase().startsWith(code+'-'))){reject('set-or-number');continue;}
 if(normalizeName(b.name).replaceAll(' - ', ', ')!==normalizeName(p.name)){reject('name-conflict');continue;}
 const group=groupKey(p);
 const targets=prints.filter(q=>printGroup.get(q.id)===group&&numberKey(printNumber(q))===numberKey(n));
 if(targets.length!==1){reject('no-gallery-print');continue;}
 candidates.push({p,target:targets[0],b,group});
 }
 // Count claims before checking secondary evidence: conflicting candidates cannot disappear into a valid-looking singleton.
 const claims=new Map<string,number>();for(const c of candidates)claims.set(c.target.id,(claims.get(c.target.id)??0)+1);
 const proposed=new Map(candidates.map(c=>[c.p.idProduct,c]));
 const evidence:Evidence[]=[];const overrides={...previous};
 for(const c of candidates){
 const {p,target,b,group}=c;active=p.idProduct;
 if(protectedPrints.has(target.id)&&previous[p.idProduct]!==target.id){reject('protected-target');continue;}
 if(claims.get(target.id)!==1){reject('duplicate-target');continue;}
 const peers=(groups.get(group)??[]).flatMap<{p:Product;target:Print}>(p=>{
 const candidate=proposed.get(p.idProduct);if(candidate)return [candidate];
 const known=previous[p.idProduct]??[...automatic].find(([,id])=>id===p.idProduct)?.[0];
 const target=prints.find(q=>q.id===known);
 return target?[{p,target}]:[];
 });
 const normal=peers.filter(q=>basePrint(q.target));
 const special=peers.filter(q=>!normal.includes(q));
 const pairs=normal.flatMap(n=>special.map(s=>({n:prices.get(n.p.idProduct),s:prices.get(s.p.idProduct)}))).filter((q):q is {n:number;s:number}=>q.n!==undefined&&q.s!==undefined);
 const inversions=peers.flatMap(a=>peers.filter(b=>comparePrints(a.target,b.target)<0&&Number(a.p.idProduct)>Number(b.p.idProduct)).map(b=>({low:prices.get(a.p.idProduct),high:prices.get(b.p.idProduct)})));
 const guard=pairs.some(q=>q.n>=q.s)?'price-conflict':inversions.some(q=>q.low===undefined||q.high===undefined||q.low>=q.high)?'order-conflict':undefined;
 if(guard){reject(guard);if(Object.hasOwn(previous,p.idProduct)){delete overrides[p.idProduct];removed.push(p.idProduct);}continue;}
 const second=b.tcg_player_id?tcg.get(b.tcg_player_id):undefined;
 if(second?.number&&numberKey(second.number)!==numberKey(printNumber(target))){reject('tcgcsv-conflict');continue;}
 const ownPairs=normal.includes(c)?special.map(s=>({n:prices.get(p.idProduct),s:prices.get(s.p.idProduct)})):normal.map(n=>({n:prices.get(n.p.idProduct),s:prices.get(p.idProduct)}));
 const pair=ownPairs.find(q=>q.n!==undefined&&q.s!==undefined&&q.n<q.s);
 if(!second?.number&&!pair){reject('no-second-evidence');continue;}
 overrides[p.idProduct]=target.id;
 evidence.push({product:p.idProduct,print:target.id,number:printNumber(target),blueprint:b.id,tcgplayer:b.tcg_player_id??null,tcgNumber:second?.number??null,via:second?.number?'tcgcsv':'price',normalPrice:pair?.n??null,specialPrice:pair?.s??null});
 }
 return {overrides,evidence,rejected,review,existingConflicts,removed,automatic:automatic.size,prints:prints.length,products:products.length};
}
