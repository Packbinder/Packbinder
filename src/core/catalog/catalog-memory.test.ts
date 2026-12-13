import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { useTmpDir } from '../../../tests/helpers/tmp';
import { moduleFixture, numbered, setRecord } from '../../../tests/helpers/catalog';
import { magic } from '../../../modules/games/magic/loader';
import * as sourceFetch from './fetch';
import * as apply from './apply';
import * as games from '../modules/games';
import { buildPackage, applyRegisterChanges, sealPackage } from './package-build';
import { verifyPackage } from './package-verify';
import { testKeys } from '../../../tests/helpers/catalog-package';
import { scaled } from '../../../tests/helpers/time';
const tmp = useTmpDir(); afterEach(() => vi.restoreAllMocks());
function sample(phase: string) { process.stdout.write(JSON.stringify({ phase, ...process.memoryUsage(), maxRSS: process.resourceUsage().maxRSS }) + '\n'); }

// Run only via test:memory, in a separate process with its own fixed V8 heap.
test('100000 cards across two games build and seal below 1 GiB', async () => {
  vi.spyOn(games, 'gameModules').mockReturnValue([magic, { manifest: moduleFixture.manifest, async *load() {
    yield setRecord;
    for (let n = 0; n < 50_000; n++) yield numbered(n);
    sample('load-demo-end'); process.stdout.write(JSON.stringify({ phase: 'load-and-apply', sourceHeapPeak: sourcePeak, applyHeapPeak: applyPeak }) + '\n');
  } }]);
  const dataDir = tmp(); const workDir = tmp(); const outDir = tmp(); await mkdir(join(dataDir, 'registry'));
  let sourcePeak = 0; const realFetcher = sourceFetch.createSourceFetcher;
  vi.spyOn(sourceFetch, 'createSourceFetcher').mockImplementation(opts => { const f = realFetcher(opts); return { async fetchJson(...args) { const data = await f.fetchJson(...args); sourcePeak = Math.max(sourcePeak, process.memoryUsage().heapUsed); return data; } }; });
  let applyPeak = 0; const realApply = apply.applyBatch;
  vi.spyOn(apply, 'applyBatch').mockImplementation((...args) => { const result = realApply(...args); applyPeak = Math.max(applyPeak, process.memoryUsage().heapUsed); return result; });
  sample('start');
  const built = await buildPackage({ games: ['magic', 'demo-game'], dataDir, workDir, outDir, sleep: async () => {}, fetchImpl: async input => {
    const url = String(input);
    if (url.endsWith('/SetList.json')) return Response.json({ data: Array.from({ length: 400 }, (_, n) => ({ code: `S${n}`, name: `Synthetic set ${n}`, type: 'expansion', totalSetSize: 125 })) });
    const code = /\/(S\d+)\.json$/.exec(url)?.[1]; if (!code) throw new Error(`Unexpected URL ${url}`);
    return Response.json({ data: { cards: Array.from({ length: 125 }, (_, n) => ({ uuid: `${code}-${n}`, number: String(n), name: `Synthetic card ${n}`, finishes: ['nonfoil', 'foil'], identifiers: { mcmId: String(Number(code.slice(1)) * 250 + n * 2 + 1), mcmIdFoil: String(Number(code.slice(1)) * 250 + n * 2 + 2) }, foreignData: [], text: 'Synthetic unused source text '.repeat(40) })), sealedProduct: [] } });
  } });
  process.stdout.write(JSON.stringify({ phase: 'load-and-apply', sourceHeapPeak: sourcePeak, applyHeapPeak: applyPeak }) + '\n');
  sample('build'); expect(built.report.newIds).toHaveLength(100_401);
  await applyRegisterChanges({ dataDir, outDir }); sample('register');
  await sealPackage({ outDir, version: built.version, dataCommit: 'synthetic-memory-test', signingKeyFile: join(testKeys, '../test.key') }); sample('seal');
  const verified = await verifyPackage(join(outDir, 'package'), testKeys);
  try { expect(Object.values(verified.manifest.games).reduce((n, g) => n + g.items, 0)).toBe(100_000); } finally { await verified.cleanup(); }
  expect(JSON.parse(await readFile(join(outDir, 'status.json'), 'utf8')).packageChanged).toBe(true);
  sample('verify'); expect(process.resourceUsage().maxRSS).toBeLessThan(1_048_576);
}, scaled(600_000));
