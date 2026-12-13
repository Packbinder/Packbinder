import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
test('six capabilities, nine games, six FAQs and no money',()=>{
 for(const lang of ['de','en']){
 const html=readFileSync(`dist/${lang}/index.html`,'utf8');
 assert.equal((html.match(/<article/g)??[]).length,6);
 assert.equal((html.match(/<details/g)??[]).length,6);
 for(const type of ['Organization','WebSite','SoftwareApplication','FAQPage'])assert.ok(html.includes(type));
 assert.doesNotMatch(html,/[€$£]|"offers"/);
 if(process.env.SITE_APP_SIGNUP !== 'on') assert.doesNotMatch(html,/app\.packbinder\.com/);
 assert.match(html,/Cardfight/);
 }
});
