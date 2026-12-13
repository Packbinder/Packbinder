import { copyFile, mkdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
const source = 'modules/games/pokemon/mapping/sealed-tcgplayer.jsonl';
for (const kind of process.argv.slice(2)) {
  const dir = `.next/standalone/dist/${kind}/mapping`;
  await mkdir(dir,{recursive:true});
  const target = `${dir}/sealed-tcgplayer.jsonl`;
  if (existsSync(source)) await copyFile(source,target);
  else await rm(target,{force:true});
}
// Next may trace the checkout path; only the copies next to the bundles belong in the image.
await rm('.next/standalone/modules/games/pokemon/mapping/sealed-tcgplayer.jsonl',{force:true});
