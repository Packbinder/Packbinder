import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { expect, test } from 'vitest';
import { useTmpDir } from '../tests/helpers/tmp';
import { productListUrl } from '../modules/sources/cardmarket/product-list';
import { createModule } from './module-new';
// Spec Modul-Vorlage §4.2: module:check names file and field of each error, stage by stage.
const tmp = useTmpDir();
const tsx = import.meta.resolve('tsx');
const folder = 'modules/games/test-game';
async function repo(kind: 'sealed' | 'full' = 'sealed', options: { fill?: boolean; idGame?: number } = {}) {
  const root = tmp(); mkdirSync(join(root, 'modules/games'), { recursive: true });
  for (const path of ['src', 'tests', 'modules/sources', 'modules/games/_sealed']) symlinkSync(resolve(path), join(root, path));
  writeFileSync(join(root, 'modules/games/index.ts'), "import type { GameModule } from '../../src/core/modules/game-module';\nexport const modules: readonly GameModule[] = [];\n");
  await createModule({ id: 'test-game', kind, idGame: 99, nameEn: 'Test Game', nameDe: 'Testspiel' }, root);
  const url = productListUrl(options.idGame ?? 99);
  writeFileSync(join(root, folder, 'fixtures/responses.json'), JSON.stringify({ [url]: { products: [
    { idProduct: 1, name: 'Synthetic Box', categoryName: 'Test Display' }, { idProduct: 2, name: 'Synthetic Lot', categoryName: 'Test Lot' }] } }));
  writeFileSync(join(root, folder, 'fixtures/recording.json'), JSON.stringify({ url, total: 2, recorded: 2, categories: ['Test Display', 'Test Lot'] }));
  if (options.fill !== false) {
    edit(root, 'manifest.ts', '    // Enter the categories', "    'Test Display': 'display',\n    // Enter the categories");
    edit(root, 'loader.test.ts', 'const excluded: string[] = [];', "const excluded: string[] = ['Test Lot'];");
  }
  return root;
}
function edit(root: string, file: string, from: string, to: string) {
  const path = join(root, folder, file); const text = readFileSync(path, 'utf8');
  if (!text.includes(from)) throw new Error(`${file}: ${from} not found`);
  writeFileSync(path, text.replace(from, to));
}
const check = async (root: string, id = 'test-game') => JSON.parse((await promisify(execFile)('node', ['--import', tsx, resolve('tests/helpers/module-check.ts'), id, root])).stdout) as { stage: string; errors: string[] } | null;
const at = (file: string, message: string) => `${folder}/${file}: ${message}`;

test('a filled sealed scaffold passes stages 1 to 5', async () => {
  expect(await check(await repo())).toBeNull();
}, 30_000);
test('reports a missing folder and a missing recording', async () => {
  const root = await repo();
  expect(await check(root, 'other-game')).toEqual({ stage: 'files', errors: ['modules/games/other-game: missing, create it with pnpm module:new other-game'] });
  rmSync(join(root, folder, 'fixtures/responses.json'));
  expect(await check(root)).toEqual({ stage: 'files', errors: [at('fixtures/responses.json', 'missing, record it with pnpm exec tsx scripts/record-fixture-sealed.ts test-game')] });
}, 30_000);
test('reports a module missing in the list', async () => {
  const root = await repo(); const index = join(root, 'modules/games/index.ts');
  writeFileSync(index, readFileSync(index, 'utf8').replace('[testGame]', '[]'));
  expect(await check(root)).toEqual({ stage: 'registration', errors: ['modules/games/index.ts: testGame is missing in the modules list'] });
}, 30_000);
test('reports a manifest that does not compile with its file', async () => {
  const root = await repo(); edit(root, 'manifest.ts', "kind: 'sealed',", "kind: 'sealed',,");
  const result = await check(root);
  expect(result?.stage).toBe('manifest'); expect(result?.errors).toHaveLength(1); expect(result?.errors[0]).toMatch(/^modules\/games\/test-game\/manifest\.ts: \S/);
}, 30_000);
test('reports manifest rules with the field path', async () => {
  const root = await repo(); edit(root, 'manifest.ts', "base: 'avg30'", "base: 'missing'");
  expect(await check(root)).toEqual({ stage: 'manifest', errors: [at('manifest.ts', 'priceReferences.0.base: invalid price reference field')] });
}, 30_000);
test('reports empty categories', async () => {
  expect(await check(await repo('sealed', { fill: false }))).toEqual({ stage: 'manifest', errors: [at('manifest.ts', 'sealedCategories.map: enter the categories from fixtures/recording.json')] });
}, 30_000);
test('reports a recording under another URL', async () => {
  expect(await check(await repo('sealed', { idGame: 98 }))).toEqual({ stage: 'contract', errors: [at('fixtures/responses.json', `no answer for ${productListUrl(99)}`)] });
}, 30_000);
test('a full scaffold fails until the card source is there', async () => {
  const root = await repo('full');
  expect(await check(root)).toEqual({ stage: 'loader', errors: [at('loader.ts', 'probeList: card source missing')] });
  edit(root, 'loader.ts', 'probeList: [', `probeList: [{ source: 'cardmarket', url: productListUrl(99, 'singles'), schema: productListSchema },`);
  expect(await check(root)).toEqual({ stage: 'contract', errors: [at('loader.ts', 'card source missing: settle the rights first, ADR 0001')] });
}, 30_000);

const cli = (root: string, ...args: string[]) => promisify(execFile)('node', ['--import', tsx, resolve('scripts/module-check.ts'), ...args], { cwd: root })
  .then(r => ({ code: 0, ...r }), e => e as { code: number; stdout: string; stderr: string });
test('CLI refuses a path or a missing ID and prints one line per error', async () => {
  const root = await repo();
  for (const args of [['../x'], [], ['test-game', 'more']]) expect(await cli(root, ...args)).toMatchObject({ code: 1, stderr: expect.stringContaining('Usage: pnpm module:check <id>') });
  expect(await cli(root, 'other-game')).toMatchObject({ code: 1, stderr: 'modules/games/other-game: missing, create it with pnpm module:new other-game\n' });
}, 60_000);
