import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
test('only seeded, image-blocked and value-masked app screenshots are published',()=>{
 const manifest=JSON.parse(readFileSync('public/screens/manifest.json','utf8'));
 assert.equal(manifest.source,'E2E_SEED');
 assert.equal(manifest.images,'blocked');
 assert.equal(manifest.values,'masked');
 assert.equal(manifest.files.length,8);
 for(const name of manifest.files){
 const png=readFileSync('public/screens/'+name);
 assert.equal(png.subarray(1,4).toString(),'PNG');
 }
});
