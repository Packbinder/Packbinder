import { parseArgs } from 'node:util';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { gameModules } from '../src/core/modules/games';
import { buildPackage, applyRegisterChanges, activateGeneration, sealPackage } from '../src/core/catalog/package-build';
import { probeCatalog } from '../src/core/catalog/package-probe';
import { verifyPackage } from '../src/core/catalog/package-verify';
import { generateSigningKey } from '../src/core/catalog/package-keys';
async function main() {
const command = process.argv[2];
try {
  const { values } = parseArgs({ args: process.argv.slice(3), options: Object.fromEntries(['data', 'work', 'out', 'dir', 'keys', 'version', 'data-commit', 'key-file', 'games', 'published', 'deadline-minutes', 'cache', 'name', 'build-id', 'content-hash'].map(name => [name, { type: 'string' as const }])) });
  function required(key: string) { const value = values[key]; if (typeof value !== 'string' || !value) throw new Error(`--${key} fehlt`); return value; }
  async function dataDirectory() {
    const dir = required('data');
    for (const path of [dir, join(dir, 'registry')]) {
      const info = await stat(path).catch(error => {
        if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
        throw error;
      });
      if (!info?.isDirectory()) throw new Error(`--data benötigt ein vorhandenes Daten-Repo mit registry/: ${path}`);
    }
    return dir;
  }
  switch (command) {
    case 'probe': {
      const result = await probeCatalog({ games: required('games').split(','), cacheDir: typeof values.cache === 'string' ? values.cache : undefined, signal: new AbortController().signal });
      console.log(JSON.stringify(result)); process.exitCode = result.valid ? 0 : 1; break;
    }
    case 'build': {
      const result = await buildPackage({ dataDir: await dataDirectory(), workDir: required('work'), outDir: required('out'), buildId: typeof values['build-id'] === 'string' ? values['build-id'] : undefined, games: typeof values.games === 'string' ? values.games.split(',') : gameModules().map(g => g.manifest.id), publishedDir: typeof values.published === 'string' ? values.published : undefined, deadlineMinutes: values['deadline-minutes'] === undefined ? undefined : Number(values['deadline-minutes']) });
      console.log(JSON.stringify({ ...result.status, contentHash: result.contentHash, version: result.version })); break;
    }
    case 'apply-register': await applyRegisterChanges({ dataDir: await dataDirectory(), outDir: required('out') }); console.log('{"registerApplied":true}'); break;
    case 'activate': await activateGeneration({ workDir: required('work') }); console.log('{"activated":true}'); break;
    case 'seal': {
      // --build-id und --content-hash nur zusammen: der Bau-Job gibt beide weiter (Seal-Job in build.yml).
      const expect = values['build-id'] !== undefined || values['content-hash'] !== undefined ? { buildId: required('build-id'), contentHash: required('content-hash') } : undefined;
      await sealPackage({ outDir: required('out'), version: required('version'), dataCommit: required('data-commit'), signingKeyFile: required('key-file'), dataDir: typeof values.data === 'string' ? values.data : undefined, expect }); console.log('{"sealed":true}'); break;
    }
    case 'verify': {
      const result = await verifyPackage(required('dir'), required('keys'));
      try { console.log(JSON.stringify({ valid: true, version: result.manifest.version, games: Object.keys(result.manifest.games) })); } finally { await result.cleanup(); } break;
    }
    // Nur Pfade auf stdout; der private Schlüssel erscheint nie in einer Ausgabe.
    case 'keygen': console.log(JSON.stringify(await generateSigningKey({ outDir: required('out'), name: required('name') }))); break;
    default: throw new Error('Befehl: probe | build | apply-register | activate | seal | verify | keygen');
  }
} catch (error) {
  console.error(JSON.stringify({ valid: false, code: (error as { code?: string }).code ?? 'INVALID', message: (error as Error).message }));
  process.exitCode = command === 'verify' ? 2 : 1;
}

}
void main();
