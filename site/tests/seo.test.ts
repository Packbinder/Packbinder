import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
test('sitemap, language pairs, no inline CSS, no browser JS or unintended registration links',()=>{
 const xml=readFileSync('dist/sitemap.xml','utf8');
 assert.ok((xml.match(/<loc>/g)??[]).length>=8);
 assert.equal((xml.match(/hreflang="x-default"/g)??[]).length,(xml.match(/<loc>/g)??[]).length);
 assert.doesNotMatch(xml,/lastmod/);
 for(const path of ['de','en','de/impressum','en/imprint','de/datenschutz','en/privacy']){
 const html=readFileSync('dist/'+path+'/index.html','utf8');
 for(const tag of html.match(/<script\b[^>]*>/g)??[])assert.match(tag,/type="application\/ld\+json"/);
 assert.doesNotMatch(html,/<style\b|style=|<script[^>]*src=/);
 if(process.env.SITE_APP_SIGNUP !== 'on' || !['de','en'].includes(path)) assert.doesNotMatch(html,/app\.packbinder\.com/);
 for(const lang of ['de','en','x-default'])assert.match(html,new RegExp('hreflang="'+lang+'"'));
 }
 const robots=readFileSync('public/robots.txt','utf8');
 assert.doesNotMatch(robots,/Disallow:\s*\/\s*$/m);
 for(const folder of ['/_astro/','/brand/','/screens/'])assert.doesNotMatch(robots,new RegExp('Disallow: '+folder));
});
