import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createSourceFetcher } from '../src/core/catalog/fetch';
import { mtgjson } from '../modules/sources/mtgjson';
import { cardmarket } from '../modules/sources/cardmarket';
type Obj = Record<string, unknown>;
const pick = (obj: Obj, keys: string[]) => Object.fromEntries(keys.filter(k => obj[k] !== undefined).map(k => [k, obj[k]]));
const brief = (obj: Obj) => pick(obj, ['code', 'name', 'releaseDate', 'type', 'isOnlineOnly', 'totalSetSize']);
const identifiers = (obj: Obj) => ({ identifiers: pick(obj.identifiers as Obj ?? {}, ['mcmId', 'mcmIdFoil']) });
async function main() {
  const f = createSourceFetcher({ sources: [mtgjson, cardmarket], cacheDir: resolve(tmpdir(), 'packbinder-fixture-recorder'), version: '0.1.0', signal: new AbortController().signal });
  const listUrl = 'https://mtgjson.com/api/v5/SetList.json';
  const list = (await f.fetchJson('mtgjson', listUrl) as { data: Obj[] }).data;
  const largest = [...list].filter(s => !s.isOnlineOnly && !['token', 'alchemy', 'treasure_chest'].includes(String(s.type))).sort((a, b) => Number(b.totalSetSize) - Number(a.totalSetSize))[0];
  const codes = ['KHM', 'NEO', String(list.find(s => s.type === 'token')!.code), String(list.find(s => s.isOnlineOnly)!.code), String(largest.code)];
  const responses: Record<string, unknown> = { [listUrl]: { data: list.filter(s => codes.includes(String(s.code))).map(brief) } };
  const sealedCounts: number[] = []; const sides: string[] = [];
  for (const code of ['KHM', 'NEO']) {
    const url = `https://mtgjson.com/api/v5/${code}.json`; const raw = (await f.fetchJson('mtgjson', url) as { data: Obj }).data;
    const cards = raw.cards as Obj[]; const chosen = new Map<unknown, Obj>();
    const front = cards.find(c => c.side === 'a')!;
    chosen.set(front.uuid, front);
    const back = cards.find(c => c.number === front.number && c.side === 'b')!; chosen.set(back.uuid, back);
    for (const c of cards) { if (chosen.size >= 5) break; chosen.set(c.uuid, c); }
    const sealed = (raw.sealedProduct as Obj[] ?? []).filter(p => (p.identifiers as Obj)?.mcmId).slice(0, 2);
    sealedCounts.push(sealed.length); sides.push(...[...new Set(cards.map(c => String(c.side ?? 'single'))) ]);
    responses[url] = { data: { ...brief(raw), cards: [...chosen.values()].map(c => ({ ...pick(c, ['uuid', 'number', 'name', 'rarity', 'finishes', 'side']), ...identifiers(c), foreignData: (c.foreignData as Obj[] ?? []).filter(v => v.language === 'German').map(v => pick(v, ['language', 'name'])) })),
      sealedProduct: sealed.map(p => ({ ...pick(p, ['uuid', 'name', 'category', 'subtype', 'releaseDate']), ...identifiers(p) })) } };
  }
  const url = 'https://downloads.s3.cardmarket.com/productCatalog/productList/products_nonsingles_1.json';
  const products = (await f.fetchJson('cardmarket', url) as { products: Obj[] }).products;
  const categories = [...new Set(products.map(p => String(p.categoryName)))].sort();
  const chosen = new Map<unknown, Obj>();
  for (const category of categories) { const p = products.find(p => p.categoryName === category)!; chosen.set(p.idProduct, p); }
  const sealedIds = new Set(Object.values(responses).flatMap(r => ((r as { data: { sealedProduct?: Obj[] } }).data.sealedProduct ?? []).map(p => String((p.identifiers as Obj).mcmId))));
  for (const p of products) if (sealedIds.has(String(p.idProduct))) chosen.set(p.idProduct, p);
  for (const p of products) { if (chosen.size >= 30) break; chosen.set(p.idProduct, p); }
  responses[url] = { products: [...chosen.values()].slice(0, 30).map(p => pick(p, ['idProduct', 'name', 'categoryName', 'idExpansion', 'dateAdded'])) };
  const dir = resolve('modules/games/magic/fixtures'); await mkdir(dir, { recursive: true });
  await writeFile(resolve(dir, 'responses.json'), JSON.stringify(responses, null, 2) + '\n');
  await writeFile(resolve(dir, 'recording.json'), JSON.stringify({ recordedAt: new Date().toISOString(), sets: ['KHM', 'NEO'], listCodes: codes, types: [...new Set(list.map(s => s.type))].sort(), largest: brief(largest), sealedCounts, sides: [...new Set(sides)], categories }, null, 2) + '\n');
  console.log(JSON.stringify({ sets: 2, cards: 10, sealedCounts, largest: { code: largest.code, totalSetSize: largest.totalSetSize }, categories }));
}
void main().catch(e => { console.error(e); process.exitCode = 1; });
