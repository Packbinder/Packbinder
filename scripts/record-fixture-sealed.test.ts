import { cpSync, mkdirSync, symlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, test } from 'vitest';
import { useTmpDir } from '../tests/helpers/tmp';
import { createModule } from './module-new';
import { recordTargets } from './record-fixture-sealed';
// Spec Modul-Vorlage §4.3: a game outside the fixed list brings its Cardmarket number in its manifest.
const tmp = useTmpDir();
test('without arguments the fixed games, with arguments only those', async () => {
  expect(await recordTargets([])).toEqual([['one-piece', 18], ['riftbound', 22], ['vanguard', 8], ['digimon', 17]]);
  expect(await recordTargets(['vanguard'])).toEqual([['vanguard', 8]]);
});
test('a new game takes the number from its manifest', async () => {
  const root = tmp(); mkdirSync(join(root, 'modules/games'), { recursive: true });
  for (const path of ['src', 'tests', 'modules/sources', 'modules/games/_sealed']) symlinkSync(resolve(path), join(root, path));
  cpSync('modules/games/index.ts', join(root, 'modules/games/index.ts'));
  await createModule({ id: 'test-game', kind: 'sealed', idGame: 99, nameEn: 'Test Game', nameDe: 'Test Game' }, root);
  expect(await recordTargets(['test-game'], root)).toEqual([['test-game', 99]]);
});
test.each([
  ['cyberpunk', 'cyberpunk: fixtures/responses.json holds other sources, use its own recorder'],
  ['missing', 'missing: modules/games/missing/manifest.ts not found'],
  ['../x', '../x: the ID needs lower case letters'],
])('refuses %s', async (id, message) => { await expect(recordTargets([id])).rejects.toThrow(message); });
