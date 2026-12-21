import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { coreCategorySchema, gameManifestSchema } from '../src/core/modules/game-manifest';
// Writes the scaffold of a game module and registers it (CONTRIBUTING.md, "Game module").
const USAGE = 'Usage: pnpm module:new <id> --sealed|--full --cardmarket <idGame> [--name-en <name>] [--name-de <name>]';
const INDEX = 'modules/games/index.ts';
type Options = { id: string; kind: 'sealed' | 'full'; idGame: number; nameEn: string; nameDe: string };

export const exportName = (id: string) => id.replace(/-+([a-z0-9]?)/g, (_, next: string) => next.toUpperCase());

// Names the templates use themselves; `await` and `undefined` pass the check in `usable` but not as a module export.
const TAKEN = ['manifest', 'modules', 'sealed', 'cards', 'responses', 'recording', 'excluded', 'expect', 'test', 'createSealedModule', 'checkContract', 'fixtureContext', 'moduleContext',
  'gameManifestSchema', 'productListSchema', 'productListUrl', 'productSchema', 'await', 'undefined'];
function usable(name: string, index: string) {
  if (TAKEN.includes(name) || new RegExp(`\\b${name}\\b`).test(index)) return false;
  try { new Function(`'use strict'; const ${name} = 0;`); return true; } catch { return false; }
}

function manifestFile({ id, kind, idGame, nameEn, nameDe }: Options) {
  const full = kind === 'full';
  return `import { gameManifestSchema } from '../../../src/core/modules/game-manifest';
export const manifest = gameManifestSchema.parse({
  id: '${id}', kind: '${kind}', names: { de: ${JSON.stringify(nameDe)}, en: ${JSON.stringify(nameEn)} }, languages: ['en'],
${full ? `  variants: [{ id: 'normal', names: { de: 'Normal', en: 'Normal' } }],
  // Enter the card source in sources and as primarySource once its rights are settled (docs/adr/0001-datenquellen-und-rechte.md).
` : ''}  sources: { cardmarket: { idGame: ${idGame} } }, primarySource: 'cardmarket',
${full ? `  priceKeys: { normal: [{ source: 'cardmarket', field: 'trend' }] },
` : ''}  sealedPriceKeys: [{ source: 'cardmarket', field: 'trend' }], priceReferences: [{ source: 'cardmarket', field: 'trend', base: 'avg30', confirm: 'avg7' }],
  sealedCategories: { source: 'cardmarket', map: {
    // Enter the categories from fixtures/recording.json: 'Cardmarket category': ${coreCategorySchema.options.map(c => `'${c}'`).join(' | ')}
  } },
});
`;
}
function loaderFile({ kind, idGame }: Options, name: string) {
  if (kind === 'sealed') return `import { createSealedModule } from '../_sealed/create-sealed-module';
import { manifest } from './manifest';
export const ${name} = createSealedModule(manifest);
`;
  return `import type { CatalogRecord } from '../../../src/core/catalog/records';
import type { GameModule } from '../../../src/core/modules/game-module';
import { productListSchema, productListUrl, productSchema } from '../../sources/cardmarket/product-list';
import { createSealedModule } from '../_sealed/create-sealed-module';
import { manifest } from './manifest';
const sealed = createSealedModule(manifest);
// Gap 1: yield sets and cards from a source with settled rights (docs/adr/0001-datenquellen-und-rechte.md).
// Example: modules/games/lorcana/loader.ts.
function cards(): AsyncIterable<CatalogRecord> { throw new Error('card source missing: settle the rights first, ADR 0001'); }
export const ${name}: GameModule = { manifest,
  // Gap 2: add the list of the card source ({ source, url, schema }).
  probeList: [{ source: 'cardmarket', url: productListUrl(${idGame}), schema: productListSchema.extend({ products: productSchema.array() }) }],
  async *load(ctx) { yield* cards(); yield* sealed.load(ctx); } };
`;
}
const contextFile = `import type { LoaderContext } from '../../../../src/core/modules/game-module';
import { moduleContext } from '../../../../tests/helpers/module-context';
import responses from './responses.json';
// Recorded source answers for the module test and pnpm module:check; merge further recordings here.
export function fixtureContext(): LoaderContext { return moduleContext(responses).ctx; }
`;
const testFile = ({ id }: Options, name: string) => `import { expect, test } from 'vitest';
import { checkContract } from '../../../tests/contract/check-contract';
import { modules } from '../index';
import { fixtureContext } from './fixtures/context';
import recording from './fixtures/recording.json';
import { ${name} } from './loader';
// Cardmarket categories left out on purpose (assembled lots, accessories); every other recorded category is in the manifest.
const excluded: string[] = [];
test('${id} is registered', () => {
  expect(modules).toContain(${name});
});
test('${id} passes the contract with its recorded answers', async () => {
  expect(await checkContract(${name}, fixtureContext())).toEqual([]);
});
test('${id} maps or excludes every recorded category', () => {
  expect(recording.categories.filter(c => !${name}.manifest.sealedCategories.map[c]).sort()).toEqual([...excluded].sort());
});
`;

function register(index: string, id: string, name: string) {
  const line = `import { ${name} } from './${id}/loader';`;
  const anchor = /^import type \{ GameModule \}/gm; const list = /^(export const modules: readonly GameModule\[\] = \[)(.*)(\];)$/gm;
  if (index.match(anchor)?.length !== 1 || index.match(list)?.length !== 1) throw new Error(`${INDEX} has an unexpected form, nothing was changed. Add by hand: ${line} and ${name} at the end of the modules list`);
  return index.replace(anchor, match => `${line}\n${match}`).replace(list, (_, open: string, names: string, close: string) => `${open}${names ? `${names}, ` : ''}${name}${close}`);
}

/** Writes the scaffold and returns the written paths; every refusal leaves the tree as it was. */
export async function createModule(options: Options, root = process.cwd()): Promise<string[]> {
  const { id, idGame } = options; const folder = `modules/games/${id}`; const name = exportName(id);
  if (!gameManifestSchema.shape.id.safeParse(id).success) throw new Error(`${id}: the ID needs lower case letters, digits and hyphens and starts with a letter`);
  if (!Number.isSafeInteger(idGame) || idGame <= 0) throw new Error('--cardmarket needs a positive whole number, the Cardmarket idGame');
  const index = await readFile(join(root, INDEX), 'utf8');
  if (index.includes(`'./${id}/loader'`)) throw new Error(`${id} is already registered in ${INDEX}`);
  if (!usable(name, index)) throw new Error(`${id}: the export name ${name} is reserved or already in use, choose another ID`);
  const registered = register(index, id, name);
  const files: [string, string][] = [['manifest.ts', manifestFile(options)], ['loader.ts', loaderFile(options, name)], ['fixtures/context.ts', contextFile], ['loader.test.ts', testFile(options, name)]];
  // Without `recursive` an existing folder fails here, before anything is written.
  await mkdir(join(root, folder)).catch((error: NodeJS.ErrnoException) => { throw error.code === 'EEXIST' ? new Error(`${folder} already exists`) : error; });
  const draft = join(root, `${INDEX}.${process.pid}.tmp`);
  try {
    await mkdir(join(root, folder, 'fixtures'));
    for (const [file, text] of files) await writeFile(join(root, folder, file), text);
    await writeFile(draft, registered); await rename(draft, join(root, INDEX));
  } catch (error) {
    await rm(join(root, folder), { recursive: true, force: true }); await rm(draft, { force: true });
    throw error;
  }
  return [...files.map(([file]) => `${folder}/${file}`), INDEX];
}

function options(): Options {
  try {
    const { values, positionals } = parseArgs({ allowPositionals: true, options: { sealed: { type: 'boolean' }, full: { type: 'boolean' }, cardmarket: { type: 'string' }, 'name-en': { type: 'string' }, 'name-de': { type: 'string' } } });
    if (positionals.length === 1 && Boolean(values.sealed) !== Boolean(values.full) && values.cardmarket) {
      const nameEn = values['name-en'] || positionals[0];
      return { id: positionals[0], kind: values.full ? 'full' : 'sealed', idGame: Number(values.cardmarket), nameEn, nameDe: values['name-de'] || nameEn };
    }
  } catch { /* unknown or incomplete option */ }
  throw new Error(USAGE);
}
async function main() {
  const chosen = options(); const { id } = chosen; const written = await createModule(chosen);
  const steps = [
    `Record the fixture: pnpm exec tsx scripts/record-fixture-sealed.ts ${id}`,
    `Enter the categories from modules/games/${id}/fixtures/recording.json in sealedCategories.map (manifest.ts) or in excluded (loader.test.ts)`,
    ...(chosen.kind === 'full' ? ['Fill both gaps marked in loader.ts; a new source needs a rights decision first (docs/adr/0001-datenquellen-und-rechte.md)'] : []),
    `Check the module: pnpm module:check ${id}`,
    `Probe the real source: pnpm catalog:package probe --games ${id}`,
  ];
  console.log(['Written:', ...written.map(file => `  ${file}`), '', 'Next steps:', ...steps.map((step, i) => `  ${i + 1}. ${step}`), '', 'A scaffold is not an accepted game: open an idea before you start, see CONTRIBUTING.md.'].join('\n'));
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error: Error) => { console.error(error.message); process.exitCode = 1; });
}
