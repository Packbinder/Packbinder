import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createSourceFetcher } from '../src/core/catalog/fetch';
import { cardmarket } from '../modules/sources/cardmarket';
// Raw responses stay in the temporary cache. Repository fixtures use this whitelist only.
const f = createSourceFetcher({ sources: [cardmarket], cacheDir: resolve(tmpdir(), 'packbinder-fixture-recorder'), version: '0.1.0', signal: new AbortController().signal });
// Optional game IDs as arguments record only those games (`… record-fixture-sealed.ts vanguard`); without, all of them.
const GAMES = [['one-piece', 18], ['riftbound', 22], ['vanguard', 8], ['digimon', 17]] as const;
async function main() {
  const only = process.argv.slice(2);
  for (const [game, id] of GAMES.filter(([game]) => !only.length || only.includes(game))) {
    const url = `https://downloads.s3.cardmarket.com/productCatalog/productList/products_nonsingles_${id}.json`;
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
void main().catch(e => { console.error(e); process.exitCode = 1; });
