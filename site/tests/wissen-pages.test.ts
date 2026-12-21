import { parseFrontmatter } from 'astro/markdown';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { contentPath, wissenSchema } from '../src/wissen.ts';
const entries=['de','en'].flatMap(lang=>{try{return readdirSync(`src/content/wissen/${lang}`).filter(f=>f.endsWith('.md')).map(f=>{
 const raw=readFileSync(`src/content/wissen/${lang}/${f}`,'utf8');
 const data=wissenSchema.parse(parseFrontmatter(raw).frontmatter);
 assert.equal(data.lang,lang);assert.equal(data.slug+'.md',f);
 return data;
});}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return [];throw error;}});
test('knowledge index links entries; pages have JSON-LD, translation, sources and reciprocal game links',()=>{
 for(const lang of ['de','en']){
 const path=lang==='de'?'de/wissen':'en/guides';
 const index=readFileSync(`dist/${path}/index.html`,'utf8');assert.match(index,/<h1/);
 for(const e of entries.filter(e=>e.lang===lang))assert.ok(index.includes(`href="${contentPath(e)}"`));
 }
 for(const e of entries){
 const html=readFileSync(`dist${contentPath(e)}index.html`,'utf8');
 const alternate=entries.find(o=>o.lang!==e.lang&&o.kind===e.kind&&o.key===e.key);assert.ok(alternate);
 assert.ok(html.includes(`href="https://packbinder.com${contentPath(alternate)}"`));
 const data=JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)![1]);
 assert.equal(data['@graph'][0]['@type'],'Article');assert.equal(data['@graph'][0].dateModified,e.stand);
 assert.equal(data['@graph'][1]['@type'],'BreadcrumbList');
 assert.match(html,/CC BY-NC 4.0/);assert.ok(html.includes(e.pruefenBis));
 for(const q of e.quellen)assert.ok(html.includes(`href="${q.url.replaceAll('&','&amp;')}"`));
 for(const other of entries.filter(o=>o.lang===e.lang&&o.kind!==e.kind&&o.spiele.some(g=>e.spiele.includes(g))))assert.ok(html.includes(`href="${contentPath(other)}"`));
 assert.doesNotMatch(html,/<img[^>]+(?:card|sealed)|[€$£]|"offers"|app\.packbinder\.com/);
 }
});

test('English article addresses use English slugs and complete unique language/key pairs',()=>{
 const expected=['collection-value','price-sources','card-condition','grading','sealed','rarity-and-variants-in-packbinder','master-sets','storage','counterfeits','moving-your-collection','checking-your-collection','selling-cards','card-languages','new-sets','documenting-your-collection'];
 assert.deepEqual(entries.filter(e=>e.lang==='en'&&e.kind==='article').map(e=>e.slug).sort(),expected.sort());
 assert.equal(new Set(entries.map(e=>e.lang+'/'+e.kind+'/'+e.key)).size,entries.length);
 for(const e of entries)assert.equal(entries.filter(o=>o.lang!==e.lang&&o.kind===e.kind&&o.key===e.key).length,1,e.key);
});
