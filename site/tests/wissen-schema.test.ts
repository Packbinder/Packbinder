import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wissenSchema, contentPath } from '../src/wissen.ts';
const valid = {title:'Titel',description:'Beschreibung',lang:'de',kind:'article',slug:'zustand',key:'condition',stand:'2026-11-25',pruefenBis:'2027-11-25',spiele:['pokemon'],quellen:[{title:'Hersteller',url:'https://www.pokemon.com/',primaer:true}]};
test('knowledge schema rejects missing fields, invalid dates, games and missing primary source',()=>{
 assert.ok(wissenSchema.safeParse(valid).success);
 for(const patch of [{title:''},{title:'x'.repeat(61)},{description:'x'.repeat(156)},{stand:'2026-02-30'},{pruefenBis:'2027-11-24'},{spiele:['other']},{spiele:[]},{quellen:[]},{quellen:[{title:'Fan',url:'https://example.org',primaer:false}]}]) assert.equal(wissenSchema.safeParse({...valid,...patch}).success,false,JSON.stringify(patch));
 for(const key of Object.keys(valid)){const input:Record<string,unknown>={...valid};delete input[key];assert.equal(wissenSchema.safeParse(input).success,false,key);}
});
test('language and kind determine public routes',()=>{
 assert.equal(contentPath(valid),'/de/wissen/zustand/');
 assert.equal(contentPath({...valid,lang:'en'}),'/en/guides/zustand/');
 assert.equal(contentPath({...valid,kind:'game',slug:'pokemon'}),'/de/pokemon/');
});
