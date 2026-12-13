import { execFileSync } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, vi, afterEach } from 'vitest';
import { useTmpDir } from '../../../tests/helpers/tmp';
import { moduleFixture, setRecord, numbered } from '../../../tests/helpers/catalog';
import * as games from '../modules/games';
import { checkCatalogData, emptyCatalogData, writeCatalogData } from './catalog-data';
import { buildPackage } from './package-build';
import { scaled } from '../../../tests/helpers/time';
const tmp = useTmpDir(); afterEach(() => vi.restoreAllMocks());
// The shared CI runner shares its CPUs with other jobs; the CI budget grows with TEST_TIME_FACTOR (tests/helpers/time.ts).
const stepLimitMs = scaled(120_000);

test('catalog:check and build handle 100000 IDs, 250000 mappings and a base file over 2 MB within bounded local and CI time budgets', async () => {
  vi.spyOn(games, 'gameModules').mockReturnValue([{ manifest: moduleFixture.manifest, async *load() { yield setRecord; for (let n = 0; n < 4000; n++) yield numbered(n); } }]);
  const dataDir = tmp(); const data = emptyCatalogData();
  for (let n = 0; n < 100_000; n++) data.registry.push({ id: `01K8${String(n).padStart(22, '0')}`, game: 'demo-game', kind: n === 0 ? 'set' : 'card', createdAt: '2026-10-20T00:00:00.000Z' });
  data.mappings.push({ id: data.registry[0].id, game: 'demo-game', keyspace: 'set', source: 'demo-source', externalId: 'set', status: 'active', since: '20261020.1' });
  for (let n = 0; n < 249_999; n++) data.mappings.push({ id: data.registry[n % (data.registry.length - 1) + 1].id, game: 'demo-game', keyspace: 'item', source: 'demo-source', externalId: `card-${n}`, status: 'active', since: '20261020.1' });
  await writeCatalogData(dataDir, data); execFileSync('git', ['init', '-q', dataDir]); execFileSync('git', ['-C', dataDir, 'add', '.']);
  execFileSync('git', ['-C', dataDir, '-c', 'core.hooksPath=/dev/null', '-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '-qm', 'large synthetic baseline']);
  const baseBytes = (await stat(join(dataDir, 'mappings/demo-game/demo-source.jsonl'))).size; expect(baseBytes).toBeGreaterThan(2 * 1024 * 1024);
  const checkStart = performance.now(); await checkCatalogData(dataDir, 'HEAD'); const checkMs = performance.now() - checkStart;
  expect(checkMs).toBeLessThan(stepLimitMs);
  const outDir = tmp(); const buildStart = performance.now();
  const built = await buildPackage({ games: ['demo-game'], dataDir, workDir: tmp(), outDir, fetchImpl: async () => { throw new Error('No network allowed'); } });
  const buildMs = performance.now() - buildStart;
  expect(built.report.newIds).toHaveLength(0); expect(built.status.registerChanged).toBe(false); expect(buildMs).toBeLessThan(stepLimitMs);
  expect(JSON.parse(await readFile(join(outDir, 'payload.json'), 'utf8')).entries['demo-game']).toHaveLength(4001);
  process.stdout.write(JSON.stringify({ registerIds: data.registry.length, mappings: data.mappings.length, loadedCards: 4000, baseBytes, checkMs: Math.round(checkMs), buildMs: Math.round(buildMs) }) + '\n');
}, 2 * stepLimitMs + 30_000);
