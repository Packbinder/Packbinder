import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { createSourceFetcher } from '../src/core/catalog/fetch';
import { gameManifestSchema } from '../src/core/modules/game-manifest';
import { cardmarket } from '../modules/sources/cardmarket';
import { productListUrl } from '../modules/sources/cardmarket/product-list';
// Optional game IDs as arguments record only those games (`… record-fixture-sealed.ts vanguard`); without, all of them.
const GAMES = [['one-piece', 18], ['riftbound', 22], ['vanguard', 8], ['digimon', 17]] as const;

/** Games and Cardmarket numbers to record; a game outside the list brings its number in its manifest (Spec Modul-Vorlage §4.3). */
export async function recordTargets(args: string[], root = process.cwd()): Promise<[game: string, idGame: number][]> {
  if (!args.length) return GAMES.map(([game, id]) => [game, id]);
  const targets: [string, number][] = [];
  for (const game of args) {
    const known = GAMES.find(([id]) => id === game);
    if (known) { targets.push([game, known[1]]); continue; }
    if (!gameManifestSchema.shape.id.safeParse(game).success) throw new Error(`${game}: the ID needs lower case letters, digits and hyphens and starts with a letter`);
    const folder = `modules/games/${game}`;
    if (!existsSync(join(root, folder, 'manifest.ts'))) throw new Error(`${game}: ${folder}/manifest.ts not found`);
    const { manifest } = await import(/* @vite-ignore */ pathToFileURL(join(root, folder, 'manifest.ts')).href) as { manifest?: { sources?: { cardmarket?: { idGame?: unknown } } } };
    const idGame = manifest?.sources?.cardmarket?.idGame;
    if (typeof idGame !== 'number' || !Number.isSafeInteger(idGame) || idGame <= 0) throw new Error(`${game}: manifest.ts has no sources.cardmarket.idGame`);
    // A module with answers of other sources has its own recorder; this one would overwrite them.
    const responses = join(root, folder, 'fixtures/responses.json');
    if (existsSync(responses) && Object.keys(JSON.parse(await readFile(responses, 'utf8'))).some(url => url !== productListUrl(idGame))) throw new Error(`${game}: fixtures/responses.json holds other sources, use its own recorder`);
    targets.push([game, idGame]);
  }
  return targets;
}

async function main() {
  // Raw responses stay in the temporary cache. Repository fixtures use this whitelist only.
  const f = createSourceFetcher({ sources: [cardmarket], cacheDir: resolve(tmpdir(), 'packbinder-fixture-recorder'), version: '0.1.0', signal: new AbortController().signal });
  for (const [game, id] of await recordTargets(process.argv.slice(2))) {
    const url = productListUrl(id);
    const raw = await f.fetchJson('cardmarket', url) as { products: Record<string, unknown>[] };
    const categories = [...new Set(raw.products.map(p => String(p.categoryName)))].sort();
    const chosen = new Map<unknown, Record<string, unknown>>();
    for (const category of categories) { const p = raw.products.find(p => p.categoryName === category)!; chosen.set(p.idProduct, p); }
    for (const p of raw.products) { if (chosen.size >= 30) break; chosen.set(p.idProduct, p); }
    const products = [...chosen.values()].slice(0, 30).map(p => Object.fromEntries(['idProduct', 'name', 'categoryName', 'idExpansion', 'dateAdded'].filter(k => p[k] !== undefined).map(k => [k, p[k]])));
    const dir = resolve(`modules/games/${game}/fixtures`); await mkdir(dir, { recursive: true });
    await writeFile(resolve(dir, 'responses.json'), JSON.stringify({ [url]: { products } }, null, 2) + '\n');
    await writeFile(resolve(dir, 'recording.json'), JSON.stringify({ recordedAt: new Date().toISOString(), url, total: raw.products.length, recorded: products.length, categories }, null, 2) + '\n');
    console.log(JSON.stringify({ game, total: raw.products.length, recorded: products.length, categories }));
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(e => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; });
}
