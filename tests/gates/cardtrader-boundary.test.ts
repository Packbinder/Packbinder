import {expect,test} from 'vitest';
import {globSync,readFileSync} from 'node:fs';
import {cardTraderViolations} from './cardtrader-boundary';
test('CardTrader endpoints and client imports stay in the two maintenance clients and tools',()=>{
 const violations=globSync(['src/**/*.{ts,tsx,mjs}','modules/**/*.{ts,tsx,mjs}','scripts/**/*.{ts,tsx,mjs}']).filter(f=>!f.endsWith('.test.ts')).flatMap(f=>cardTraderViolations(f,readFileSync(f,'utf8')));
 expect(violations).toEqual([]);
});
test('rejects endpoint literals and static/dynamic/client re-exports in app, loaders and package code',()=>{
 for(const [file,code] of [
 ['src/core/catalog/build.ts',"const host='https://api.cardtrader.com/api/v2';"],
 ['src/app/page.tsx',"const host='https://api.cardtrader\\u002ecom';"],
 ['modules/games/riftbound/loader.ts',"import {loadCardTrader} from './mapping/cardtrader';"],
 ['src/core/catalog/package/build.ts',"export * from '../../../../modules/games/riftbound/mapping/cardtrader';"],
 ['modules/games/riftbound/loader.ts',"import('./mapping/cardtrader')"],
 ['modules/games/yugioh/loader.ts',"require('./mapping/cardtrader')"],
 ] as const)expect(cardTraderViolations(file,code),file).not.toEqual([]);
 expect(cardTraderViolations('modules/games/riftbound/mapping/build.ts',"import type {Blueprint} from './cardtrader'")).toEqual([]);
 for(const file of ['modules/games/yugioh/mapping/cardtrader.ts','modules/games/riftbound/mapping/cardtrader.ts','scripts/map-yugioh.ts','scripts/map-riftbound.ts'])
 expect(cardTraderViolations(file,"fetch('https://api.cardtrader.com/api/v2')")).toEqual([]);
});
