import { execFile } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { rename } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import ts from 'typescript';
import { expect, test, vi } from 'vitest';
import { useTmpDir } from '../tests/helpers/tmp';
import { createModule, exportName } from './module-new';
// Spec Modul-Vorlage §4.1: module:new writes a scaffold, registers it and leaves the tree alone on every refusal.
vi.mock('node:fs/promises', async importOriginal => {
  const fs = await importOriginal<typeof import('node:fs/promises')>();
  return { ...fs, rename: vi.fn(fs.rename) };
});
const tmp = useTmpDir();
const INDEX = 'modules/games/index.ts';
const options = { id: 'test-game', kind: 'sealed' as const, idGame: 99, nameEn: 'Test Game', nameDe: 'Testspiel' };
function repo() {
  const root = tmp(); mkdirSync(join(root, 'modules/games/test-dir'), { recursive: true });
  cpSync(INDEX, join(root, INDEX)); writeFileSync(join(root, 'modules/games/test-dir/notes.txt'), 'kept');
  return root;
}
const tree = (root: string) => Object.fromEntries(readdirSync(root, { recursive: true, withFileTypes: true })
  .map(e => join(e.parentPath, e.name)).sort().map(p => [p.slice(root.length + 1), readdirOr(p)]));
function readdirOr(path: string) { try { return readFileSync(path, 'utf8'); } catch { return null; } }
const read = (root: string, file: string) => readFileSync(join(root, file), 'utf8');
// The last registered module today, read from the real index: a contributor's new game must not break this test.
const lastModule = /= \[(?:.*, )?(\w+)\];$/m.exec(readFileSync(INDEX, 'utf8'))![1];
const files = (id: string) => ['manifest.ts', 'loader.ts', 'fixtures/context.ts', 'loader.test.ts'].map(f => `modules/games/${id}/${f}`);

test('export names are camel case', () => {
  expect(['one-piece', 'magic', 'a-1-b', 'one-piece-'].map(exportName)).toEqual(['onePiece', 'magic', 'a1B', 'onePiece']);
});
test('creates a sealed module and registers it', async () => {
  const root = repo();
  expect(await createModule(options, root)).toEqual([...files('test-game'), INDEX]);
  const index = read(root, INDEX);
  expect(index.split("import { testGame } from './test-game/loader';")).toHaveLength(2);
  expect(index).toContain(`${lastModule}, testGame];`);
  expect(index.replace("import { testGame } from './test-game/loader';\n", '').replace(', testGame]', ']')).toBe(readFileSync(INDEX, 'utf8'));
  const manifest = read(root, 'modules/games/test-game/manifest.ts');
  expect(manifest).toContain('idGame: 99'); expect(manifest).toContain('map: {'); expect(manifest).toContain("kind: 'sealed'");
  for (const category of ['display', 'booster', 'etb_bundle', 'box_collection', 'tin', 'deck', 'blister', 'other']) expect(manifest).toContain(`'${category}'`);
  expect(read(root, 'modules/games/test-game/loader.ts')).toContain('export const testGame = createSealedModule(manifest);');
});
test('creates a full module with both gaps marked', async () => {
  const root = repo();
  expect(await createModule({ ...options, kind: 'full' }, root)).toEqual([...files('test-game'), INDEX]);
  const loader = read(root, 'modules/games/test-game/loader.ts');
  for (const text of ['Gap 1', 'Gap 2', "throw new Error('card source missing: settle the rights first, ADR 0001')", 'productListUrl(99)']) expect(loader).toContain(text);
  expect(read(root, 'modules/games/test-game/manifest.ts')).toContain("kind: 'full'");
});
test.each(['sealed', 'full'] as const)('keeps quotes in names and writes valid TypeScript: %s', async kind => {
  const root = repo(); const nameEn = 'Disney\'s "T\\est" ${x} `y`';
  await createModule({ ...options, kind, nameEn }, root);
  for (const file of [...files('test-game'), INDEX]) {
    const source = read(root, file);
    expect(ts.transpileModule(source, { reportDiagnostics: true, fileName: file, compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).diagnostics, file).toEqual([]);
  }
  const names: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isPropertyAssignment(node) && node.name.getText() === 'names' && ts.isObjectLiteralExpression(node.initializer)) {
      for (const p of node.initializer.properties) if (ts.isPropertyAssignment(p) && p.name.getText() === 'en' && ts.isStringLiteral(p.initializer)) names.push(p.initializer.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile('manifest.ts', read(root, 'modules/games/test-game/manifest.ts'), ts.ScriptTarget.Latest, true));
  expect(names[0]).toBe(nameEn);
});
test.each<[string, Partial<typeof options>]>([
  ...['Bad', '../x', 'switch', 'await', 'modules', 'manifest', 'test', 'vanguard', 'test-dir', 'one-piece-'].map((id): [string, Partial<typeof options>] => [id, { id }]),
  ...[0, 1.5, NaN].map((idGame): [string, Partial<typeof options>] => [`idGame ${idGame}`, { idGame }]),
])('refuses without touching the tree: %s', async (_name, change) => {
  const root = repo(); const before = tree(root);
  await expect(createModule({ ...options, ...change }, root)).rejects.toThrow();
  expect(tree(root)).toEqual(before);
});
test('refuses a reformatted index and names both lines to add by hand', async () => {
  const root = repo(); writeFileSync(join(root, INDEX), read(root, INDEX).replace('= [', '= [\n  ')); const before = tree(root);
  const error = await createModule(options, root).catch((e: Error) => e) as Error;
  expect(error).toBeInstanceOf(Error);
  expect(error.message).toContain("import { testGame } from './test-game/loader';"); expect(error.message).toMatch(/testGame .*modules/);
  expect(tree(root)).toEqual(before);
});
test('leaves the tree unchanged when the index cannot be replaced', async () => {
  const root = repo(); const before = tree(root);
  vi.mocked(rename).mockRejectedValueOnce(new Error('simulated rename failure'));
  await expect(createModule(options, root)).rejects.toThrow('simulated rename failure');
  expect(tree(root)).toEqual(before);
});

const cli = (root: string, ...args: string[]) => promisify(execFile)('node', ['--import', import.meta.resolve('tsx'), resolve('scripts/module-new.ts'), ...args], { cwd: root })
  .then(r => ({ code: 0, ...r }), e => e as { code: number; stdout: string; stderr: string });
test('CLI needs exactly one kind and the Cardmarket number', async () => {
  const root = repo(); const before = tree(root);
  for (const args of [['test-game', '--cardmarket', '99'], ['test-game', '--sealed', '--full', '--cardmarket', '99'], ['test-game', '--sealed'], ['--sealed', '--cardmarket', '99'], ['test-game', '--sealed', '--cardmarket', '99', '--unknown']]) {
    const result = await cli(root, ...args);
    expect(result.code, args.join(' ')).toBe(1);
    expect(result.stderr).toContain('Usage: pnpm module:new <id> --sealed|--full --cardmarket <idGame> [--name-en <name>] [--name-de <name>]');
  }
  expect(tree(root)).toEqual(before);
}, 60_000);
test('CLI reports a refusal on stderr and the next steps in order on success', async () => {
  const root = repo();
  expect(await cli(root, 'vanguard', '--sealed', '--cardmarket', '8')).toMatchObject({ code: 1, stdout: '', stderr: expect.stringContaining('vanguard') });
  const result = await cli(root, 'test-game', '--sealed', '--cardmarket', '99', '--name-en', 'Test Game');
  expect(result.code).toBe(0);
  const steps = ['record-fixture-sealed.ts test-game', 'fixtures/recording.json', 'pnpm module:check test-game', 'pnpm catalog:package probe --games test-game', 'A scaffold is not an accepted game'].map(text => result.stdout.indexOf(text));
  expect(steps.every(at => at >= 0)).toBe(true); expect(steps).toEqual([...steps].sort((a, b) => a - b));
  expect(read(root, 'modules/games/test-game/manifest.ts')).toContain('names: { de: "Test Game", en: "Test Game" }');
}, 60_000);
