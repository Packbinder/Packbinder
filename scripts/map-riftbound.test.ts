import {expect,test} from 'vitest';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
test('CLI refuses in-repository work before fetching or changing overrides',async()=>{
 const result=await promisify(execFile)('node',['--import','tsx','scripts/map-riftbound.ts','--cardtrader','--work','.'],{env:{...process.env,CARDTRADER_TOKEN:'synthetic-secret'}}).catch(e=>e);
 expect(result.code).toBe(1);expect(result.stderr).toContain('WORK_OUTSIDE_REPO');expect(result.stderr+result.stdout).not.toContain('synthetic-secret');
});

import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {useTmpDir} from '../tests/helpers/tmp';
const tmp=useTmpDir();
test('offline cached CLI validates real response shapes, writes proven pairs and leaves prior null intact',async()=>{
 const repo=tmp(),work=tmp(),day=new Date().toISOString().slice(0,10),dir=join(work,day);
 await mkdir(join(repo,'modules/games/riftbound'),{recursive:true});await mkdir(join(dir,'cardtrader'),{recursive:true});
 const file=join(repo,'modules/games/riftbound/cardmarket-overrides.json');await writeFile(file,JSON.stringify({'99':null}));
 const cache=async(name:string,data:unknown)=>writeFile(join(dir,name+'.json'),JSON.stringify(data));
 await cache('gallery-0',{metadata:{totalItems:2},data:['001','001a'].map((n,i)=>({id:'p'+i,name:'Synthetic',publicCode:'OGN-'+n+'/298',set:{value:{id:'OGN',label:'Origins'}},rarity:{value:{label:i?'Showcase':'Rare'}},cardType:{type:[{id:'unit'}]}}))});
 await cache('singles',{products:[1,2].map(id=>({idProduct:id,idExpansion:6286,name:'Synthetic'}))});
 // A real non-foil guide may omit trend-foil.
 await cache('guide',{createdAt:new Date().toISOString(),priceGuides:[{idProduct:1,trend:1},{idProduct:2,trend:0,'trend-foil':10}]});
 await cache('cardtrader/games',[{id:22,name:'Riftbound'}]);await cache('cardtrader/expansions',[{id:10,game_id:22,code:'OGN',name:'Origins'}]);
 await cache('cardtrader/10',[1,2].map((id,i)=>({id,game_id:22,expansion_id:10,name:'Synthetic',card_market_ids:[id],tcg_player_id:100+id,fixed_properties:{collector_number:i?'001a':'001'}})));
 await cache('tcg-groups',{success:true,results:[{groupId:1}]});
 await cache('tcg-1',{success:true,results:[{productId:101,name:'Synthetic',extendedData:[{name:'Number',value:'001/298'}]},{productId:102,name:'Synthetic',extendedData:null}]});
 const result=await promisify(execFile)('node',['--import',import.meta.resolve('tsx'),resolve('scripts/map-riftbound.ts'),'--cardtrader','--work',work],{cwd:repo,env:{...process.env,CARDTRADER_TOKEN:'synthetic-secret'}});
 expect(JSON.parse(result.stdout).added).toBe(2);expect(result.stdout+result.stderr).not.toContain('synthetic-secret');
 expect(JSON.parse(await readFile(file,'utf8'))).toEqual({'1':'p0','2':'p1','99':null});
 const report=JSON.parse(await readFile(join(dir,'measurement.json'),'utf8'));expect(report.evidence.map((e:{via:string})=>e.via)).toEqual(['tcgcsv','price']);
});
