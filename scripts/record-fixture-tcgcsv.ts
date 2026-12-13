import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { syntheticPrices } from '../modules/sources/tcgcsv/price-guide';
// TCGCSV-Aufzeichnung (Spec Preise §7.8): Kategorie-IDs, `last-updated.txt`, je Spiel die Gruppen und eine Gruppe mit
// `products` und `prices`. Seriell mit 200 ms Abstand (Modul: 100 ms). Nur IDs und Untertypen echt; jede Preiszahl wird ersetzt,
// Produkte nur mit IDs (keine Namen, Bilder oder URLs).
const base = 'https://tcgcsv.com'; const agent = 'Packbinder/0.1.0';
// Spiel → erwarteter Kategoriename bei TCGplayer und die aufgezeichnete Gruppe (dieselben Sets wie die Katalog-Fixtures).
const games = { magic: { name: 'Magic', group: 2750 }, pokemon: { name: 'Pokemon', group: 604 }, lorcana: { name: 'Lorcana TCG', group: 22937 }, 'one-piece': { name: 'One Piece Card Game' }, riftbound: { name: 'Riftbound League of Legends Trading Card Game' } } as const;
type Envelope = { success: boolean; errors: unknown[]; results: Record<string, unknown>[] };
let last = 0;
async function get(path: string): Promise<Response> {
  const wait = last + 200 - Date.now(); if (wait > 0) await setTimeout(wait); last = Date.now();
  const response = await fetch(`${base}${path}`, { headers: { 'User-Agent': agent } });
  if (!response.ok) throw Error(`${path}: ${response.status}`);
  return response;
}
const json = async (path: string) => await (await get(path)).json() as Envelope;
const pick = (row: Record<string, unknown>, keys: string[]) => Object.fromEntries(keys.filter(k => row[k] !== undefined).map(k => [k, row[k]]));
async function main() {
  const lastUpdated = (await (await get('/last-updated.txt')).text()).trim();
  const categories = await json('/tcgplayer/categories');
  const ids = Object.fromEntries(Object.entries(games).map(([game, g]) => {
    const found = categories.results.filter(c => c.name === g.name);
    if (found.length !== 1) throw Error(`${game}: Kategorie ${g.name} nicht eindeutig`);
    return [game, { categoryId: found[0].categoryId, name: found[0].name }];
  }));
  const responses: Record<string, unknown> = { [`${base}/last-updated.txt`]: lastUpdated };
  const recorded: Record<string, unknown> = {};
  for (const [game, g] of Object.entries(games)) {
    if (!('group' in g)) continue;
    const category = ids[game].categoryId as number;
    const groups = await json(`/tcgplayer/${category}/groups`);
    responses[`${base}/tcgplayer/${category}/groups`] = { ...groups, results: groups.results.map(r => pick(r, ['groupId', 'name', 'abbreviation', 'isSupplemental', 'categoryId'])) };
    const products = await json(`/tcgplayer/${category}/${g.group}/products`);
    responses[`${base}/tcgplayer/${category}/${g.group}/products`] = { ...products, results: products.results.map(r => pick(r, ['productId', 'groupId', 'categoryId'])) };
    const prices = await json(`/tcgplayer/${category}/${g.group}/prices`);
    responses[`${base}/tcgplayer/${category}/${g.group}/prices`] = syntheticPrices(prices);
    recorded[game] = { categoryId: category, groups: groups.results.length, group: g.group, products: products.results.length, prices: prices.results.length,
      subTypes: [...new Set(prices.results.map(r => String(r.subTypeName)))].sort() };
  }
  const dir = resolve('modules/sources/tcgcsv/fixtures'); await mkdir(dir, { recursive: true });
  await writeFile(resolve(dir, 'responses.json'), JSON.stringify(responses, null, 2) + '\n');
  await writeFile(resolve(dir, 'recording.json'), JSON.stringify({ recordedAt: new Date().toISOString(), lastUpdated, categories: ids, recorded,
    synthetic: 'Every price number is replaced by syntheticPrices; null stays null. Products carry IDs only.' }, null, 2) + '\n');
  console.log(JSON.stringify({ lastUpdated, categories: ids, recorded }));
}
void main().catch(e => { console.error(e); process.exitCode = 1; });
