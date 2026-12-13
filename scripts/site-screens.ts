// Run from the repository root, after pnpm build, serially (not next to a build or E2E run).
// Server start, first account with the setup code and the synthetic export: scripts/e2e-instance.ts (shared with design-capture).
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium, expect } from '@playwright/test';
import { blockExternal, setUpDemoAccount, startE2EInstance } from './e2e-instance';

async function main() {
const instance = await startE2EInstance();
const base = instance.base;
let browser;
try {
 browser=await chromium.launch({headless:true});
 const context=await browser.newContext();
 await blockExternal(context,base);
 const page=await context.newPage();
 await setUpDemoAccount(page,instance);
 await mkdir('site/public/screens',{recursive:true});
 const names:string[]=[];
 for(const lang of ['de','en']) for(const scheme of ['light','dark'] as const) for(const width of [360,1280]){
  await page.setViewportSize({width,height:width===360?780:900});
  await page.emulateMedia({colorScheme:scheme});
  await page.goto(base+'/'+lang);
  await page.evaluate(()=>{document.documentElement.dataset.theme='calm';delete document.documentElement.dataset.mode;});
  await page.evaluate(()=>document.fonts.ready);
  await expect(page.getByRole('heading',{name:lang==='de'?'Gesamtwert':'Total value',exact:true})).toBeVisible();
  const name=`${lang}-${scheme}-${width}.png`;
  await page.screenshot({path:'site/public/screens/'+name,mask:[page.getByText(/[€$£]/)],maskColor:scheme==='dark'?'#1a1a1a':'#ffffff'});
  names.push(name);
 }
 await writeFile('site/public/screens/manifest.json',JSON.stringify({source:'E2E_SEED',images:'blocked',values:'masked',files:names},null,2)+'\n');
} catch(error) {
 throw new Error(error instanceof Error ? error.message : String(error));
} finally {
 await browser?.close();
 await instance.stop();
}

}
void main().catch(error=>{console.error(error instanceof Error ? error.message : String(error));process.exitCode=1;});
