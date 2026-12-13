import {expect,test,vi} from 'vitest';
import {readFile,symlink} from 'node:fs/promises';
import {join} from 'node:path';
import {useTmpDir} from '../../../../tests/helpers/tmp';
import {createCardTraderRequester,externalWork} from './cardtrader';
const tmp=useTmpDir();
test('rejects repository work and symlinks into it',async()=>{
 await expect(externalWork('.')).rejects.toThrow('WORK_OUTSIDE_REPO');
 const path=join(tmp(),'repo');await symlink(process.cwd(),path);await expect(externalWork(path)).rejects.toThrow('WORK_OUTSIDE_REPO');
});
test('fixed endpoints, validated cache, no redirect, spacing and safe diagnostics',async()=>{
 vi.stubEnv('CARDTRADER_TOKEN','synthetic-secret');
 try{
 let now=0;const starts:number[]=[];const work=tmp();
 const r=createCardTraderRequester({work,signal:new AbortController().signal,now:()=>now,sleep:async ms=>{now+=ms;},fetchImpl:async(url,opts)=>{
 expect(opts?.redirect).toBe('error');expect(new Headers(opts?.headers).get('Authorization')).toBe('Bearer synthetic-secret');starts.push(now);
 return Response.json(String(url).endsWith('expansions')?[]:[]);}});
 await r.get('expansions');await r.get('expansions');await r.get('blueprints/export?expansion_id=1');expect(starts).toEqual([0,250]);
 await expect(r.get('https://evil.test')).rejects.toThrow('CARDTRADER_PATH');
 expect(await readFile(join(work,'expansions.json'),'utf8')).not.toContain('synthetic-secret');
 const bad=createCardTraderRequester({work:tmp(),signal:new AbortController().signal,fetchImpl:async()=>{throw Error('synthetic-secret');}});
 await expect(bad.get('expansions')).rejects.toThrow(/^CARDTRADER_REQUEST_FAILED$/);
 vi.stubEnv('CARDTRADER_TOKEN','');expect(()=>createCardTraderRequester({work,signal:new AbortController().signal})).toThrow('CARDTRADER_TOKEN_MISSING');
 }finally{vi.unstubAllEnvs();}
});

test('games endpoint wraps its list in array; sanitized cache and expansion loads use Riftbound only',async()=>{
 vi.stubEnv('CARDTRADER_TOKEN','synthetic-secret');
 try{
 const {loadCardTrader}=await import('./cardtrader');
 const r=createCardTraderRequester({work:tmp(),signal:new AbortController().signal,sleep:async()=>{},fetchImpl:async url=>Response.json(String(url).endsWith('/games')?{array:[{id:22,name:'Riftbound'}]}:[])});
 expect((await loadCardTrader(r)).blueprints).toEqual([]);
 }finally{vi.unstubAllEnvs();}
});
