import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { productListUrl } from '../modules/sources/cardmarket/product-list';
import { gameManifestSchema } from '../src/core/modules/game-manifest';
import type { GameModule, LoaderContext, ProbeTarget } from '../src/core/modules/game-module';
import { checkContract } from '../tests/contract/check-contract';
import { exportName } from './module-new';
// Checks one game module and names file and field of every error (CONTRIBUTING.md, "Game module").
type Stage = 'files' | 'registration' | 'manifest' | 'loader' | 'contract';
type Issue = { path: PropertyKey[]; message: string };
const INDEX = 'modules/games/index.ts';

/** Stages 1 to 5; reports every error of the first red stage, `null` when all are green. */
export async function checkModule(id: string, root = process.cwd()): Promise<{ stage: Stage; errors: string[] } | null> {
  const folder = `modules/games/${id}`;
  const load = (file: string): Promise<Record<string, unknown>> => import(/* @vite-ignore */ pathToFileURL(join(root, folder, file)).href);
  const at = (file: string, message: string) => `${folder}/${file}: ${message}`;
  const red = (stage: Stage, errors: string[]) => ({ stage, errors: [...new Set(errors)] });
  // The modules may load another zod instance, so the issues are recognized by their shape.
  const issues = (file: string, list: Issue[]) => list.map(i => at(file, i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message));
  const failure = (file: string, error: unknown) => Array.isArray((error as { issues?: unknown } | null)?.issues) ? issues(file, (error as { issues: Issue[] }).issues)
    : [at(file, (error instanceof Error ? error.message : String(error)).replace(/\s*\n\s*/g, ' '))];

  // 1. Files
  if (!existsSync(join(root, folder))) return red('files', [`${folder}: missing, create it with pnpm module:new ${id}`]);
  const text = (file: string) => existsSync(join(root, folder, file)) ? readFileSync(join(root, folder, file), 'utf8') : '';
  const recorded = ['fixtures/responses.json', ...(['loader.test.ts', 'fixtures/context.ts'].some(file => text(file).includes('/recording.json')) ? ['fixtures/recording.json'] : [])];
  const missing = ['manifest.ts', 'loader.ts', 'loader.test.ts', 'fixtures/context.ts', ...recorded].filter(file => !existsSync(join(root, folder, file)));
  if (missing.length) return red('files', missing.map(file => at(file, recorded.includes(file) ? `missing, record it with pnpm exec tsx scripts/record-fixture-sealed.ts ${id}` : 'missing')));

  // 2. Registration, as text: a broken module must not break this stage.
  const index = readFileSync(join(root, INDEX), 'utf8').replace(/\/\/.*$/gm, '');
  const imported = new RegExp(`^import \\{ (\\w+) \\} from './${id}/loader';?`, 'm').exec(index)?.[1]; const name = imported ?? exportName(id);
  const listed = /export const modules\b[^=]*=\s*\[([^\]]*)\]/.exec(index)?.[1].split(',').map(entry => entry.trim()).includes(name);
  const unregistered = [...(imported ? [] : [`${INDEX}: import { ${name} } from './${id}/loader' is missing`]), ...(listed ? [] : [`${INDEX}: ${name} is missing in the modules list`])];
  if (unregistered.length) return red('registration', unregistered);

  // 3. Manifest
  let raw: unknown;
  try { raw = (await load('manifest.ts')).manifest; } catch (error) { return red('manifest', failure('manifest.ts', error)); }
  if (!raw) return red('manifest', [at('manifest.ts', 'export const manifest is missing')]);
  const parsed = gameManifestSchema.safeParse(raw);
  if (!parsed.success) return red('manifest', issues('manifest.ts', parsed.error.issues));
  const manifest = parsed.data;
  const wrong = [...(manifest.id === id ? [] : [at('manifest.ts', `id: must be ${id} like the folder`)]),
    ...(Object.keys(manifest.sealedCategories.map).length ? [] : [at('manifest.ts', 'sealedCategories.map: enter the categories from fixtures/recording.json')])];
  if (wrong.length) return red('manifest', wrong);

  // 4. Loader and probe list
  let game: GameModule | undefined;
  try { game = Object.values(await load('loader.ts')).find((v): v is GameModule => typeof (v as GameModule | null)?.load === 'function' && (v as GameModule).manifest?.id === id); } catch (error) { return red('loader', failure('loader.ts', error)); }
  if (!game) return red('loader', [at('loader.ts', `no export with load and the manifest of ${id}`)]);
  const probes = [game.probeList ?? []].flat() as ProbeTarget[];
  const unprobed = probes.length ? probes.flatMap((probe, i) => [...(/^https:\/\//.test(probe.url) ? [] : [at('loader.ts', `probeList.${i}.url: must start with https://`)]),
    ...(typeof probe.schema?.safeParse === 'function' ? [] : [at('loader.ts', `probeList.${i}.schema: missing`)])]) : [at('loader.ts', 'probeList: missing')];
  if (probes.length && manifest.kind === 'full' && probes.every(probe => probe.url === productListUrl(Number(manifest.sources.cardmarket?.idGame)))) unprobed.push(at('loader.ts', 'probeList: card source missing'));
  if (unprobed.length) return red('loader', unprobed);

  // 5. Contract
  let context: LoaderContext;
  try {
    const { fixtureContext } = await load('fixtures/context.ts');
    if (typeof fixtureContext !== 'function') return red('contract', [at('fixtures/context.ts', 'export function fixtureContext is missing')]);
    context = fixtureContext();
  } catch (error) { return red('contract', failure('fixtures/context.ts', error)); }
  try {
    const errors = await checkContract(game, context);
    return errors.length ? red('contract', errors.map(e => e.startsWith('manifest: ') ? at('manifest.ts', e.slice('manifest: '.length)) : at('loader.ts', e))) : null;
  } catch (error) {
    const url = /^Unexpected fetch: (.+)$/.exec(error instanceof Error ? error.message : '')?.[1];
    return red('contract', url ? [at('fixtures/responses.json', `no answer for ${url}`)] : failure('loader.ts', error));
  }
}

async function main() {
  const [id, ...rest] = process.argv.slice(2);
  if (rest.length || !gameManifestSchema.shape.id.safeParse(id).success) throw new Error('Usage: pnpm module:check <id>, the folder name under modules/games/');
  const result = await checkModule(id);
  if (result) throw new Error(result.errors.join('\n'));
  console.log(`modules/games/${id}: files, registration, manifest, loader and contract are fine; running the tests`);
  // 6. Tests
  process.exitCode = spawnSync('pnpm', ['exec', 'vitest', 'run', `modules/games/${id}/`, 'tests/contract', 'tests/gates/game-agnostic.test.ts', 'tests/gates/fixture-content.test.ts'], { stdio: 'inherit' }).status ?? 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error: Error) => { console.error(error.message); process.exitCode = 1; });
}
