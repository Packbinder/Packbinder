import { createServer } from 'node:net';
// Accessibility and link verification of the static build, serially.
import { spawn } from 'node:child_process';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import assert from 'node:assert/strict';
async function main() {
const socket=createServer();
await new Promise<void>(resolve=>socket.listen(0,'127.0.0.1',()=>resolve()));
const port=(socket.address() as {port:number}).port;
await new Promise<void>(resolve=>socket.close(()=>resolve()));
const base='http://127.0.0.1:'+port;
const server=spawn(process.execPath,['node_modules/astro/bin/astro.mjs','preview','--ignore-lock','--host','127.0.0.1','--port',String(port)],{cwd:'site',stdio:'ignore',detached:true});
let browser;
try{
 for(let i=0;;i++){
  if(server.exitCode!==null)throw new Error('Preview exited');
  if(await fetch(base+'/de/').then(r=>r.ok,()=>false))break;
  if(i>120)throw new Error('Preview timed out');
  await new Promise(r=>setTimeout(r,250));
 }
 browser=await chromium.launch();
 const out=process.env.SITE_PROOF_DIR;
 if(out)await mkdir(out,{recursive:true});
 
 const sitemap=await readFile('site/dist/sitemap.xml','utf8');
 const paths=[...sitemap.matchAll(/<loc>https:\/\/packbinder.com([^<]+)<\/loc>/g)].map(m=>m[1]);
 for(const path of paths)assert.ok(sitemap.includes('https://packbinder.com'+path));
 let probes=0;
 for(const path of paths)for(const colorScheme of ['light','dark'] as const)for(const width of [360,1280]){
  const context=await browser.newContext({viewport:{width,height:900},colorScheme});
  const page=await context.newPage();
  const foreign:string[]=[];
  page.on('request',r=>{if(new URL(r.url()).origin!==base)foreign.push(r.url());});
  const response=await page.goto(base+path);assert.equal(response?.status(),200,path);
  await page.evaluate(()=>document.fonts.ready);
  assert.deepEqual(foreign,[],path);
  if(['/de/impressum/','/de/datenschutz/','/en/imprint/','/en/privacy/'].includes(path)){
   const raw=await readFile('site/src/content/legal'+path.slice(0,-1)+'.md','utf8');
   const expected=raw.replace(/^---[\s\S]*?---\r?\n/,'').trim();
   assert.equal(await page.locator('.legal ol, .legal ul').count(),0,'legal sections must remain plain text');
   const block=page.locator('.legal-text');
   assert.ok((await block.textContent())?.trim()===expected,'legal wording and newlines must match the source');
   assert.equal(await block.evaluate(el=>getComputedStyle(el).whiteSpace),'pre-line');
   assert.ok(await block.evaluate(el=>{
    const node=el.firstChild;
    if(!node || node.nodeType!==Node.TEXT_NODE)return false;
    const text=node.textContent??'';
    const lines=[...text.matchAll(/[^\n\r]+/g)].filter(m=>m[0].trim()).slice(0,2);
    if(lines.length!==2)return false;
    const top=lines.map(m=>{
     const range=document.createRange();
     range.setStart(node,m.index!);
     range.setEnd(node,m.index!+1);
     return range.getBoundingClientRect().top;
    });
    return top[1]>top[0];
   }),'separate source lines must render on separate visual lines');
  }
  const axe=await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze();
  assert.deepEqual(axe.violations.map(v=>({id:v.id,nodes:v.nodes.map(n=>n.target)})),[],path+colorScheme+width);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),path+' overflows');
  const links=await page.locator('a[href],link[rel="alternate"],link[rel="canonical"],img[src],source[srcset]').evaluateAll(elements=>elements.map(e=>e.getAttribute('href')??e.getAttribute('src')??e.getAttribute('srcset')!));
  for(const href of links){
   const url=new URL(href,base+path);
   if(url.origin!==base && url.origin!=='https://packbinder.com')continue;
   const target=await page.request.get(base+url.pathname);
   assert.equal(target.status(),200,path+' -> '+href);
   if(url.hash)assert.equal(await page.locator(url.hash).count(),1,url.hash);
  }
  const alternates=await page.locator('link[rel="alternate"]').evaluateAll(es=>es.map(e=>[e.getAttribute('hreflang'),e.getAttribute('href')]));
  assert.equal(alternates.length,3);
  const language=path.split('/')[1];
  assert.ok(alternates.some(([l,h])=>l===language&&h==='https://packbinder.com'+path));
  const opposite=alternates.find(([l])=>l===(language==='de'?'en':'de'))?.[1];
  assert.ok(opposite);
  const other=await page.request.get(base+new URL(opposite!).pathname);
  assert.ok((await other.text()).includes('href="https://packbinder.com'+path+'"'));
  assert.ok(alternates.some(([l,h])=>l==='x-default'&&h?.includes('/en/')));
  if(out && ['/de/wissen/','/en/guides/','/de/wissen/faelschungen/','/en/guides/counterfeits/','/de/one-piece/','/en/one-piece/','/de/wissen/bestand-pruefen/','/en/guides/checking-your-collection/'].includes(path))await page.screenshot({path:`${out}/${path.slice(1,-1).replaceAll('/','-')}-${colorScheme}-${width}.png`,fullPage:true});
  probes++;await context.close();
 }
 if(out)await writeFile(out+'/checks.json',JSON.stringify({probes,axe:'WCAG 2.1 AA',links:'internal',widths:[360,1280],schemes:['light','dark']},null,2));
 console.log(`${probes} page/theme/viewport probes passed`);
}finally{
 await browser?.close();
 if(server.pid && server.exitCode===null)process.kill(-server.pid,'SIGTERM');
}

}
void main().catch(error=>{console.error(error instanceof Error ? error.message : String(error));process.exitCode=1;});
