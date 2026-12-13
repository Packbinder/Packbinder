// Run after pnpm build. Turbopack bündelt die Fotosperren (`src/core/images/photo-lock.ts`) mehrfach: in die Kopien für API-Routen
// (`chunks/`) und für SSR/Server Actions (`chunks/ssr/`). Die Probe lädt alle Server-Chunks in eine Turbopack-Runtime, sucht die echten
// Exporte über die Sourcemaps und zeigt, dass die Kopien dieselben Sperren sehen (dritte Nachbesserung #76).
import { AsyncLocalStorage } from 'node:async_hooks';
import { createRequire, SourceMap } from 'node:module';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout } from 'node:timers/promises';
import assert from 'node:assert/strict';

const server = resolve('.next/server'); const require = createRequire(join(server, 'check-built-locks.js'));
const chunkDir = join(server, 'chunks');
const chunks = readdirSync(chunkDir, { recursive: true }).filter(f => f.endsWith('.js') && !f.includes('[turbopack]_runtime') && existsSync(join(chunkDir, `${f}.map`)));
const sourcesOf = f => JSON.parse(readFileSync(join(chunkDir, `${f}.map`), 'utf8')).sources ?? [];
const holding = chunks.filter(f => sourcesOf(f).some(s => s.endsWith('src/core/images/photo-lock.ts')));
assert.ok(holding.some(f => f.startsWith('ssr/')) && holding.some(f => !f.startsWith('ssr/')), `Fotosperren nicht in API- und SSR-Kopie: ${holding}`);
// Jede Kopie des prozessweiten Zustands liest denselben Schlüssel (Fotosperren, Bildabrufe, Anmelde-Drosselung).
for (const [source, key] of [['src/core/images/photo-lock.ts', 'packbinder.images.photo-lock'], ['src/core/images/catalog.ts', 'packbinder.images.catalog'], ['src/core/auth/sign-in-limit.ts', 'packbinder.auth.sign-in-limit']]) {
  for (const f of chunks.filter(f => sourcesOf(f).some(s => s.endsWith(source)))) {
    assert.ok(readFileSync(join(chunkDir, f), 'utf8').includes(`Symbol.for("${key}")`), `${f}: ${source} ohne Symbol.for("${key}")`);
  }
}

// Wie der Next-Server (`node-environment-baseline`): Next-Module erwarten die Klasse am globalen Objekt.
globalThis.AsyncLocalStorage ??= AsyncLocalStorage;
const runtime = require('./chunks/[turbopack]_runtime.js')('server/check-built-locks.js');
for (const f of chunks) runtime.c(`server/chunks/${f}`);
/** Exporte von `src/core/collection/photos.ts` je Kopie: Name in der Quelle über die Zeile der Definition (Sourcemap). */
const lineOf = name => readFileSync('src/core/collection/photos.ts', 'utf8').split('\n').findIndex(l => l.startsWith(`export async function ${name}(`));
function exportsOf(layer) {
  const found = {};
  for (const f of holding.filter(f => f.startsWith('ssr/') === (layer === 'ssr'))) {
    const text = readFileSync(join(chunkDir, f), 'utf8'); const map = new SourceMap(JSON.parse(readFileSync(join(chunkDir, `${f}.map`), 'utf8')));
    const starts = [0]; for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
    const at = offset => { let line = starts.length - 1; while (starts[line] > offset) line--; return [line, offset - starts[line]]; };
    const lists = [...text.matchAll(/\b\w\.s\(\[([^\]]*)\],(\d+)\)/g)];
    for (const list of lists) {
      for (const [, exported, local] of list[1].matchAll(/"(\w+)",\(\)=>(\w+)/g)) {
        const def = text.indexOf(`function ${local}(`, list.index); if (def < 0) continue;
        // Minifizierte Namen wiederholen sich je Modul: die Definition gehört zur letzten Exportliste davor, die denselben Namen exportiert.
        const exports = new RegExp(`"\\w+",\\(\\)=>${local}(?!\\w)`);
        if (lists.findLast(other => other.index < def && exports.test(other[1])) !== list) continue;
        const entry = map.findEntry(...at(def));
        if (!entry.originalSource?.endsWith('src/core/collection/photos.ts')) continue;
        for (const name of ['deletePhoto', 'sweepPhotos', 'removeAccountPhotos', 'savePhoto']) {
          if (entry.originalLine === lineOf(name)) found[name] ??= runtime.m(Number(list[2])).exports[exported];
        }
      }
    }
  }
  return found;
}
const api = exportsOf('api'); const ssr = exportsOf('ssr');
assert.equal(typeof api.sweepPhotos, 'function', 'API-Kopie ohne sweepPhotos'); assert.equal(typeof api.savePhoto, 'function', 'API-Kopie ohne savePhoto');
assert.equal(typeof ssr.removeAccountPhotos, 'function', 'SSR-Kopie ohne removeAccountPhotos');

// Ohne Datenbank: jede Transaktion wird nur protokolliert; das Löschen des Kontoordners hält an, bis die Probe es freigibt.
const folder = await mkdtemp(join(tmpdir(), 'packbinder-locks-'));
const runtimeKey = Symbol.for('packbinder.runtime');
const fs = require('node:fs/promises'); const realRm = fs.rm;
try {
  globalThis[runtimeKey] = { config: { dataDir: folder } };
  const calls = []; const db = name => ({ $client: { transaction() { calls.push(name); throw Object.assign(new Error('probe'), { code: 'PROBE' }); } } });
  let release; const paused = new Promise(r => { release = r; }); let removing = 0;
  fs.rm = async (path, opts) => { if (String(path).includes('/images/user/probe-user')) { removing++; await paused; } return realRm(path, opts); };
  // SSR (Konto löschen) hält die Kontosperre; API-Aufräumen und API-Upload desselben Kontos warten darauf.
  const removal = ssr.removeAccountPhotos('probe-user').catch(() => undefined);
  for (let n = 0; n < 50 && !removing; n++) await setTimeout(10);
  assert.equal(removing, 1, 'Kontoordner wird nicht gelöscht');
  const webp = Buffer.from('UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==', 'base64');
  const sweep = api.sweepPhotos({ userId: 'probe-user', db: db('sweep') }).catch(() => undefined);
  const upload = api.savePhoto({ userId: 'probe-user', db: db('upload') }, 'probe-entry', webp).catch(() => undefined);
  await setTimeout(100);
  assert.deepEqual(calls, [], `API-Kopie wartet nicht auf die Kontosperre der SSR-Kopie: ${calls}`);
  release(); await Promise.all([removal, sweep, upload]);
  assert.deepEqual(calls.sort(), ['sweep', 'upload'], `nach der Freigabe: ${calls}`);
  console.log('Built locks: API and SSR copies share photo locks OK');
} finally {
  fs.rm = realRm; delete globalThis[runtimeKey];
  await rm(folder, { recursive: true, force: true });
}
// Offene Timer oder Handles der geladenen Module halten den Prozess nicht auf.
process.exit(0);
