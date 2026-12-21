import { parseFrontmatter } from 'astro/markdown';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { gameIds } from '../src/wissen.ts';
test('nine paired game entries cover the planned scope in 200–800 words',()=>{
 for(const lang of ['de','en'])for(const slug of gameIds){
 const file=`src/content/wissen/${lang}/${slug}.md`;assert.ok(existsSync(file),file);
 const raw=readFileSync(file,'utf8');
 const body=raw.replace(/^---[\s\S]*?---/,'');
 const words=body.match(/[\p{L}\p{N}]+(?:[-’'][\p{L}\p{N}]+)*/gu)?.length??0;
 assert.ok(words>=200&&words<=800,`${file}: ${words} words`);
 }
});
test('the first wave contains the eleven paired article subjects',()=>{
 const slugs=['sammlungswert','preisquellen','kartenzustand','grading','sealed','seltenheit-varianten','master-set','lagern','faelschungen','umziehen','bestand-pruefen'];
 for(const lang of ['de','en']){
 const entries=readdirSync(`src/content/wissen/${lang}`).filter(f=>f.endsWith('.md')).map(f=>parseFrontmatter(readFileSync(`src/content/wissen/${lang}/${f}`,'utf8')).frontmatter);
 for(const key of slugs){const data=entries.find(e=>e.key===key);assert.ok(data,key);assert.equal(data.kind,'article');assert.deepEqual(data.spiele,[...gameIds]);}
 }
 for(const lang of ['de','en'])assert.equal(readdirSync(`src/content/wissen/${lang}`).filter(f=>f.endsWith('.md')).length,24);
});
test('the second wave contains the four paired article subjects',()=>{
 const keys=['verkaufen','kartensprache','neue-sets','sammlung-dokumentieren'];
 const entries=['de','en'].flatMap(lang=>readdirSync(`src/content/wissen/${lang}`).filter(f=>f.endsWith('.md')).map(f=>parseFrontmatter(readFileSync(`src/content/wissen/${lang}/${f}`,'utf8')).frontmatter));
 for(const key of keys){
 const pair=entries.filter(e=>e.key===key);
 assert.deepEqual(pair.map(e=>e.lang).sort(),['de','en'],key);
 for(const data of pair){assert.equal(data.kind,'article');assert.equal(data.stand,'2026-12-16');}
 }
});
test('game introductions contain no repeated prose paragraphs',()=>{
 const seen=new Map<string,string>();
 for(const lang of ['de','en'])for(const slug of gameIds){
 const file=`src/content/wissen/${lang}/${slug}.md`;
 for(const paragraph of parseFrontmatter(readFileSync(file,'utf8')).content.split(/\n\s*\n/).map(p=>p.trim()).filter(p=>p&&!p.startsWith('#'))){
 const normalized=paragraph.replace(/\s+/g,' ');
 assert.ok(!seen.has(normalized),`${file} repeats ${seen.get(normalized)}`);seen.set(normalized,file);
 }
 }
});
