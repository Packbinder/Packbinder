import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
test('legal routes pair in both languages and module notices appear in the footer',()=>{
 for(const [lang,imprint,privacy] of [['de','impressum','datenschutz'],['en','imprint','privacy']]){
 for(const path of [imprint,privacy])assert.match(readFileSync(`dist/${lang}/${path}/index.html`,'utf8'),/<h1/);
 const html=readFileSync(`dist/${lang}/index.html`,'utf8');
 const notices=JSON.parse(readFileSync('src/notices.json','utf8'));
 for(const notice of notices)assert.ok(html.replaceAll('&#39;',"'").replaceAll('&quot;','"').replaceAll('&amp;','&').includes(notice[lang]));
 }
});
test('legal pages keep plain text line breaks and do not turn numbered sections into lists',()=>{
 for(const [lang,slug] of [['de','impressum'],['de','datenschutz'],['en','imprint'],['en','privacy']]){
 const html=readFileSync(`dist/${lang}/${slug}/index.html`,'utf8');
 const article=html.match(/<article class="legal">([\s\S]*?)<\/article>/)?.[1]??'';
 assert.match(article,/<div class="legal-text">/);
 assert.doesNotMatch(article,/<(?:ol|ul|li)\b/);
 const body=readFileSync(`src/content/legal/${lang}/${slug}.md`,'utf8').replace(/^---[\s\S]*?---\r?\n/,'').trim();
 const rendered=article.match(/<div class="legal-text">([\s\S]*?)<\/div>/)?.[1]??'';
 const decoded=rendered.replaceAll('&#39;',"'").replaceAll('&quot;','"').replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&amp;','&').trim();
 assert.ok(decoded===body,'legal wording and newlines survive rendering');
 }
});
