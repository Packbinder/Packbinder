import { copyFile, readFile, rm, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export async function privateIdMapHash(file) {
  const bytes = await readFile(file);
  const rows = gunzipSync(bytes).toString('utf8').trim().split('\n').map(line => JSON.parse(line));
  if (rows.filter(r => 'card' in r).length < 20_000 || rows.filter(r => 'product' in r).length < 2_000 || rows.filter(r => 'pkmnSet' in r).length < 100) {
    throw new Error('Private PKMN-Zuordnung fehlt oder ist unvollständig');
  }
  return createHash('sha256').update(bytes).digest('hex');
}

export async function copyIdMap(source, target, { publicMirror = false } = {}) {
  try { await stat(source); }
  catch (error) {
    if (error.code !== 'ENOENT' || !publicMirror) throw error;
    await rm(target, { force: true });
    return;
  }
  await copyFile(source, target);
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await copyIdMap('modules/importers/pkmn-studio/id-map.jsonl.gz', '.next/standalone/dist/import/id-map.jsonl.gz', { publicMirror: existsSync('MIRROR_SOURCE') });
  // Next.js also traces the source tree; only the runtime copy belongs in the private image.
  await rm('.next/standalone/modules/importers/pkmn-studio/id-map.jsonl.gz', { force: true });
}
