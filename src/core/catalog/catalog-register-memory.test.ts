import { join } from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';
import { afterEach, expect, test, vi } from 'vitest';
import { useTmpDir } from '../../../tests/helpers/tmp';
import { registerMemoryFixture } from '../../../tests/helpers/catalog-register-memory';
import { moduleFixture } from '../../../tests/helpers/catalog';
import { magic } from '../../../modules/games/magic/loader';
import * as games from '../modules/games';
import * as register from './catalog-data';
import { buildPackage } from './package-build';
import { scaled } from '../../../tests/helpers/time';

const tmp = useTmpDir(); afterEach(() => vi.restoreAllMocks());
test('warm builder reconciles 135000 cards and checks aliases below 1 GiB', async () => {
  vi.spyOn(games, 'gameModules').mockReturnValue([magic, moduleFixture].map(game => ({ ...game, async *load() { /* Offline: retain the complete previous generation. */ } })));
  const fixture = await registerMemoryFixture(tmp(), 135_000, { aliases: process.env.CATALOG_MEMORY_ALIASES !== '0' });
  const phases: object[] = [];
  const sample = (phase: string) => { const row = { phase, ...process.memoryUsage(), maxRSS: process.resourceUsage().maxRSS }; phases.push(row); process.stdout.write(JSON.stringify(row) + '\n'); };
  const original = register.applyCatalogRegister;
  vi.spyOn(register, 'applyCatalogRegister').mockImplementation(async (...args) => { sample('register-start'); const result = await original(...args); sample('register-end'); return result; });
  sample('fixture');
  const built = await buildPackage({ ...fixture, games: ['magic', 'demo-game'], fetchImpl: async () => { throw Error('No network allowed'); } });
  sample('build');
  expect(built.report.newIds).toEqual([]); expect(built.status.registerChanged).toBe(false);
  expect(built.report.findings).toEqual([]);
  expect(process.resourceUsage().maxRSS).toBeLessThan(1_048_576);
  // Persist optional diagnosis outside the checkout; normal tests leave only temporary data.
  if (process.env.CATALOG_MEMORY_REPORT) await writeFile(process.env.CATALOG_MEMORY_REPORT, JSON.stringify({ ...fixture, contentHash: built.contentHash, report: built.report, phases }, null, 2) + '\n');
  const ids = (await readFile(join(fixture.outDir, 'ids.jsonl'), 'utf8')).trim().split('\n');
  expect(ids).toHaveLength(fixture.cards + 2);
  if (fixture.aliases) {
    expect(ids.map(line => JSON.parse(line)).filter(row => row.status === 'withheld')).toHaveLength(1);
    expect((await readFile(join(fixture.outDir, 'aliases.jsonl'), 'utf8')).trim().split('\n')).toHaveLength(1);
  }
}, scaled(600_000));
