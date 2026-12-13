import {expect,test} from 'vitest';
import {buildOverrides,numberKey} from './build';
import type {Print} from '../loader';
const prints:Print[]=['001','001a'].map((n,i)=>({id:'p'+i,publicCode:'OGN-'+n+'/298',name:'Synthetic',legend:false,set:{id:'OGN',label:'Origins'},rarity:i?'Showcase':'Rare'}));
const products=[1,2].map(id=>({idProduct:String(id),idExpansion:'6286',name:'Synthetic'}));
const blueprints=[1,2].map((id,i)=>({id,game_id:22,expansion_id:10,name:'Synthetic',card_market_ids:[id],fixed_properties:{collector_number:i?'001a':'001'},tcg_player_id:100+id}));
const input=()=>({prints,products,blueprints:structuredClone(blueprints),tcg:new Map([[101,{number:'001/298',name:'Synthetic'}],[102,{number:'001a/298',name:'Synthetic (Alternate Art)'}]]),prices:new Map([['1',1],['2',5]]),previous:{}});
test('normalizes signature, total and leading zeroes without merging alternate art',()=>{
 expect(numberKey('OGN-301s/298')).toBe('301*');expect(numberKey('001a')).toBe('1a');expect(numberKey('R01')).toBe('r1');
});
test('requires CardTrader link to same group plus TCGCSV number; price is fallback only',()=>{
 const r=buildOverrides(input());expect(r.overrides).toEqual({'1':'p0','2':'p1'});expect(r.evidence.map(e=>e.via)).toEqual(['tcgcsv','tcgcsv']);
 const i=input();i.tcg.clear();expect(buildOverrides(i).evidence.map(e=>e.via)).toEqual(['price','price']);
 i.prices.set('2',0.5);expect(buildOverrides(i).overrides).toEqual({});
});
test('contradictory number blocks despite price; no evidence never maps',()=>{
 const i=input();i.tcg.set(102,{number:'002a',name:'Other'});expect(buildOverrides(i).overrides).toEqual({'1':'p0'});
 i.tcg.clear();i.prices.clear();expect(buildOverrides(i).overrides).toEqual({});
});
test('existing overrides including null and automatic hits are never replaced',()=>{
 const i=input();i.previous={'1':null};expect(buildOverrides(i).overrides).toEqual({'1':null,'2':'p1'});
 const unique={...i,prints:[prints[0]],products:[products[0]],previous:{}};expect(buildOverrides(unique).evidence).toEqual([]);
});
test('conflicting claims, duplicate blueprints and wrong names never map',()=>{
 const i=input();i.blueprints[1].fixed_properties.collector_number='001';expect(buildOverrides(i).overrides).toEqual({});
 const j=input();j.blueprints.push({...j.blueprints[0],id:3});expect(buildOverrides(j).overrides).toEqual({'2':'p1'});
 const k=input();k.blueprints[1].name='Other';expect(buildOverrides(k).overrides).toEqual({'1':'p0'});
});

test('a price contradiction blocks even matching TCGCSV evidence',()=>{
 const i=input();i.prices.set('2',0.5);expect(buildOverrides(i).overrides).toEqual({});
});

test('CardTrader separates subtitle with spaced hyphen where Cardmarket uses comma',()=>{
 const i=input();i.products=i.products.map(p=>({...p,name:'Synthetic, Title'}));i.prints=i.prints.map(p=>({...p,subtitle:'Title'}));
 i.blueprints=i.blueprints.map(b=>({...b,name:'Synthetic - Title'}));
 expect(buildOverrides(i).overrides).toEqual({'1':'p0','2':'p1'});
});

test('protected normal overrides still provide price evidence and veto contradictory special prices',()=>{
 const i=input();i.previous={'1':'p0'};i.prices.set('2',0.5);
 expect(buildOverrides(i).overrides).toEqual({});
 i.prices.set('2',5);i.tcg.clear();expect(buildOverrides(i).overrides).toEqual({'1':'p0','2':'p1'});
});

test('reports CardTrader disagreements with protected overrides and automatic matches without replacing them',()=>{
 const i=input();i.previous={'1':'p1'};
 expect(buildOverrides(i).existingConflicts).toEqual([{product:'1',reason:'number-or-set'}]);
 const j=input();j.prints=[j.prints[0]];j.products=[j.products[0]];j.blueprints[0].fixed_properties.collector_number='001a';
 const r=buildOverrides(j);expect(r.overrides).toEqual({});expect(r.existingConflicts).toEqual([{product:'1',reason:'number-or-set'}]);
});

test('zero trend falls back to a positive foil guide before validating a group',async()=>{
 const {guidePrice}=await import('./build');
 expect(guidePrice(0,9)).toBe(9);expect(guidePrice(null,9)).toBe(9);
 expect(guidePrice(2,9)).toBe(2);expect(guidePrice(0,0)).toBeUndefined();
});
test('overnumbered Epic Ultimate is special and does not veto the cheaper Baron base print',()=>{
 const i=input();i.prints=i.prints.map((p,n)=>({...p,publicCode:n?'UNL-238/219':'UNL-100/219',set:{id:'UNL',label:'Unleashed'},rarity:'Epic'}));
 i.products=i.products.map(p=>({...p,idExpansion:'6491'}));i.blueprints.forEach((b,n)=>{b.fixed_properties.collector_number=n?'238':'100';});
 i.tcg.set(101,{number:'100/219',name:'Synthetic'});i.tcg.set(102,{number:'238/219',name:'Synthetic Ultimate'});
 i.tcg.delete(102);expect(buildOverrides(i).overrides).toEqual({'1':'p0','2':'p1'});
});
test('swapped product IDs require supporting prices, even with agreeing TCGCSV numbers',()=>{
 const i=input();i.products=i.products.map(p=>({...p,idProduct:p.idProduct==='1'?'2':'1'}));
 i.blueprints.forEach(b=>{b.card_market_ids=[b.card_market_ids[0]===1?2:1];});
 i.prices.clear();expect(buildOverrides(i).overrides).toEqual({});
 i.prices.set('2',1);i.prices.set('1',5);expect(buildOverrides(i).overrides).toEqual({'2':'p0','1':'p1'});
 i.previous={'2':'p0','1':'p1'};i.prices.clear();
 const r=buildOverrides(i);expect(r.overrides).toEqual({});expect(r.removed).toEqual(expect.arrayContaining(['1','2']));
});

test('SP special numbers follow alternate art; same-number gallery legends still precede a and signature',()=>{
 const i=input();i.prints=i.prints.map((p,n)=>({...p,publicCode:n?'OGN-109a/298':'OGN-109/298'}));
 i.blueprints.forEach((b,n)=>{b.fixed_properties.collector_number=n?'109a':'109';});
 i.tcg.set(101,{number:'109/298',name:'Synthetic'});i.tcg.set(102,{number:'109a/298',name:'Synthetic Alt'});
 i.prints=[...i.prints,{...i.prints[1],id:'p2',publicCode:'OGN-SP3/298'}];
 i.products=[...i.products,{...i.products[1],idProduct:'3'}];
 i.blueprints=[...i.blueprints,{...i.blueprints[1],id:3,card_market_ids:[3],fixed_properties:{collector_number:'SP3'},tcg_player_id:103}];
 i.tcg.set(103,{number:'SP3/298',name:'Synthetic Special'});i.prices.set('3',10);
 expect(buildOverrides(i).overrides).toEqual({'1':'p0','2':'p1','3':'p2'});
 const j=input();j.prints=j.prints.map((p,n)=>({...p,publicCode:n?'OGN-303a/298':'OGN-303/298'}));
 j.blueprints.forEach((b,n)=>{b.fixed_properties.collector_number=n?'303a':'303';});
 j.tcg.set(101,{number:'303/298',name:'Synthetic'});j.tcg.set(102,{number:'303a/298',name:'Synthetic Alt'});
 expect(buildOverrides(j).overrides).toEqual({'1':'p0','2':'p1'});
});
