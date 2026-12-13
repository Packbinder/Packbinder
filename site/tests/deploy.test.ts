import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readlinkSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
test('publish validates before switching, retains three releases, rollback works', () => {
 const dir=mkdtempSync(join(tmpdir(),'site-publish-'));
 try {
 const source=join(dir,'source'), root=join(dir,'root'); mkdirSync(source);
 for(const lang of ['de','en']){mkdirSync(join(source,lang));writeFileSync(join(source,lang,'index.html'),'<html>demo</html>');}
 writeFileSync(join(source,'sitemap.xml'),'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://packbinder.com/de/</loc></url></urlset>');
 const run=(...args:string[])=>spawnSync('python3',['../scripts/site-deliver.py',...args],{encoding:'utf8'});
 for(let i=1;i<=4;i++) assert.equal(run('publish',source,root,`20261125T00000${i}-abcdef0`,'3').status,0);
 assert.equal(readlinkSync(join(root,'current')),'releases/20261125T000004-abcdef0');
 assert.equal(readdirSync(join(root,'releases')).length,3);
 assert.notEqual(run('publish',source,root,'20261125T000005-abcdef0','4').status,0);
 assert.equal(readlinkSync(join(root,'current')),'releases/20261125T000004-abcdef0');
 assert.equal(run('rollback',root,'20261125T000003-abcdef0').status,0);
 assert.equal(readlinkSync(join(root,'current')),'releases/20261125T000003-abcdef0');
 assert.notEqual(run('rollback',root,'../../source').status,0);
 assert.notEqual(run('publish',source,root,'20261125T000004-abcdef0','3').status,0);
 } finally {rmSync(dir,{recursive:true,force:true});}
});
test('remote protocol checks counts and sitemap, never activates after upload or check failure',()=>{
 const dir=mkdtempSync(join(tmpdir(),'site-protocol-'));
 try{
 const bin=join(dir,'bin'),source=join(dir,'source');
 mkdirSync(bin);mkdirSync(source);writeFileSync(join(source,'index.html'),'demo');
 const run=(mode:string)=>spawnSync('bash',['../scripts/site-upload.sh',source,'20261125T000001Z-abcdef0'],{
  encoding:'utf8',env:{...process.env,PATH:bin+':'+process.env.PATH,SITE_UPLOAD_USER:'demo',SITE_UPLOAD_HOST:'example.test',SITE_KEY_FILE:'/unused/key',SITE_KNOWN_HOSTS_FILE:'/unused/hosts',PROBE_DIR:dir,PROBE_MODE:mode}});
 writeFileSync(join(bin,'rsync'),'#!/bin/sh\n[ "$PROBE_MODE" != upload-fails ]\n',{mode:0o755});
 writeFileSync(join(bin,'ssh'),`#!/bin/sh
case "$*" in
 *" check "*)
 case "$PROBE_MODE" in
  wrong-count) echo 'files=2 index_de=ok index_en=ok sitemap=ok';;
  missing-map) echo 'files=1 index_de=ok index_en=ok sitemap=fehlt';;
  *) echo 'files=1 index_de=ok index_en=ok sitemap=ok';;
 esac;;
 *" activate "*) echo active >> "$PROBE_DIR/active";;
 *) exit 2;;
esac
`,{mode:0o755});
 for(const mode of ['upload-fails','wrong-count','missing-map'])assert.notEqual(run(mode).status,0,mode);
 assert.equal(run('good').status,0);
 assert.equal(readFileSync(join(dir,'active'),'utf8').trim().split('\n').length,1);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
