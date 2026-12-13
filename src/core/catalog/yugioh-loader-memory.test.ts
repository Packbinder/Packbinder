import {expect,test} from 'vitest';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createYugioh,readMapping,infoUrl,setsUrl} from '../../../modules/games/yugioh/loader';
import {createSourceFetcher} from './fetch';
import {sources} from '../../../modules/sources';
import {useTmpDir} from '../../../tests/helpers/tmp';
import {scaled} from '../../../tests/helpers/time';
const tmp=useTmpDir();
// Prints share their set prefix like real sets do; rules 1 and 2 only resolve the prefix of the expansion decision.
test('90000 singles, 14000 cards, 50000 prints and 32000 mappings fit the 384 MiB heap',async()=>{
 const file=join(tmp(),'prints.jsonl');
 const expansionRows=Array.from({length:100},(_,i)=>JSON.stringify({expansion:String(i+1),name:'Synthetic Set 0',setName:'Synthetic Set 0',prefix:'S0',via:'price'}));
 await writeFile(file,[...expansionRows,...Array.from({length:32000},(_,i)=>JSON.stringify({idProduct:String(i+1),setCode:`S0-EN${i%14000}`,rarity:'Common',rarityCode:'(R)',via:'price'}))].join('\n')+'\n');
 const mapping=await readMapping(file);expect(mapping.mappings.size).toBe(32000);expect(mapping.expansions.size).toBe(100);
 const signal=new AbortController().signal;let now=0;let peak=0;
 const f=createSourceFetcher({sources,cacheDir:tmp(),version:'memory',signal,now:()=>now,sleep:async ms=>{now+=ms;},fetchImpl:async input=>{
 const url=String(input);
 if(url===infoUrl)return Response.json({data:Array.from({length:14000},(_,i)=>({id:i+1,name:`Synthetic Card ${i}`,desc:'Synthetic unused text '.repeat(70),card_images:[{id:i+1}],card_sets:Array.from({length:i<8000?4:3},(_,n)=>({set_name:`Synthetic Set ${n}`,set_code:`S${n}-EN${i}`,set_rarity:'Common',set_rarity_code:'(R)'}))}))});
 if(url===setsUrl)return Response.json(Array.from({length:4},(_,n)=>({set_name:`Synthetic Set ${n}`,set_code:`S${n}`})));
 if(url.includes('nonsingles'))return Response.json({products:[]});
 if(url.includes('singles'))return Response.json({products:Array.from({length:90000},(_,i)=>({idProduct:i+1,idExpansion:Math.floor(i/900)+1,name:`Synthetic Card ${i%14000}`}))});
 throw Error('Unexpected URL');
 }});
 let count=0;let proved=0;for await(const row of createYugioh(mapping).load({...f,signal,known:{setState:async()=>null,setsToRefresh:async()=>[]},log(){}})){if(row.type==='card'){count++;if(!row.number.startsWith('CM'))proved++;}peak=Math.max(peak,process.memoryUsage().heapUsed);}
 expect(count).toBe(90000);expect(proved).toBe(90000);expect(process.resourceUsage().maxRSS).toBeLessThan(1_048_576);
 process.stdout.write(JSON.stringify({phase:'yugioh-loader',count,heapPeak:peak,maxRSS:process.resourceUsage().maxRSS})+'\n');
},scaled(120000));
