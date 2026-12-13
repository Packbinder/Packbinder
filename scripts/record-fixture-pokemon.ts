import { writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createSourceFetcher } from '../src/core/catalog/fetch';
import { gameSources } from '../src/core/modules/sources';
import { manifest } from '../modules/games/pokemon/manifest';
// Recorder-only endpoint whitelists. Never write raw API responses into the repository.
const f = createSourceFetcher({ sources: gameSources(manifest), cacheDir: resolve(tmpdir(), 'packbinder-fixture-recorder'), version: '0.1.0', signal: new AbortController().signal });
type Obj = Record<string, unknown>;
const pick = (obj: Obj, keys: string[]) => Object.fromEntries(keys.filter(k => obj[k] !== undefined).map(k => [k, obj[k]]));
function brief(obj: Obj) { return pick(obj, ['id', 'localId', 'name', 'cardCount', 'serie']); }
function set(obj: Obj) { return { ...pick(obj, ['id', 'name', 'releaseDate', 'cardCount', 'serie']), cards: (obj.cards as Obj[]).slice(0, 3).map(brief) }; }
function thirdParty(obj: Obj) { return obj.thirdParty ? { thirdParty: pick(obj.thirdParty as Obj, ['cardmarket']) } : {}; }
function card(obj: Obj) {
  return { ...pick(obj, ['id', 'localId', 'name', 'rarity', 'variants']), ...thirdParty(obj), ...(obj.variants_detailed ? { variants_detailed: (obj.variants_detailed as Obj[]).map(v => ({ ...pick(v, ['type', 'subtype', 'size', 'stamp']), ...thirdParty(v) })) } : {}) };
}
async function main() {
  const responses: Record<string, unknown> = {};
  const enUrl = 'https://api.tcgdex.net/v2/en/sets'; const deUrl = 'https://api.tcgdex.net/v2/de/sets';
  const en = await f.fetchJson('tcgdex', enUrl) as Obj[]; const de = await f.fetchJson('tcgdex', deUrl) as Obj[];
  const deIds = new Set(de.map(s => s.id)); let enOnly: Obj | undefined;
  for (const candidate of en.filter(s => !deIds.has(s.id) && s.id !== 'A1' && Number((s.cardCount as Obj)?.total) >= 3)) {
    const detail = await f.fetchJson('tcgdex', `https://api.tcgdex.net/v2/en/sets/${candidate.id}`) as Obj;
    if ((detail.cards as Obj[]).length >= 3) { enOnly = candidate; break; }
  }
  if (!enOnly) throw new Error('No English-only fixture set with three cards');
  const selected = new Set(['base1', String(enOnly.id), 'A1']);
  responses[enUrl] = en.filter(s => selected.has(String(s.id))).map(brief);
  responses[deUrl] = de.filter(s => selected.has(String(s.id))).map(brief);
  const cardmarketIds = new Set<number>(); let details = 0;
  for (const id of selected) {
    const url = `https://api.tcgdex.net/v2/en/sets/${id}`; const raw = await f.fetchJson('tcgdex', url) as Obj;
    responses[url] = id === 'A1' ? { ...set(raw), cards: [] } : set(raw);
    if (id === 'A1') continue;
    if (deIds.has(id)) {
      const deSetUrl = `https://api.tcgdex.net/v2/de/sets/${id}`;
      const translated = await f.fetchJson('tcgdex', deSetUrl, { optional404: true }) as Obj | null;
      responses[deSetUrl] = translated ? set(translated) : null;
    }
    for (const c of (raw.cards as Obj[]).slice(0, 3)) {
      const cardUrl = `https://api.tcgdex.net/v2/en/cards/${c.id}`;
      const safe = card(await f.fetchJson('tcgdex', cardUrl) as Obj); responses[cardUrl] = safe; details++;
      const values = [safe, ...((safe as Obj).variants_detailed as Obj[] ?? [])];
      for (const v of values) { const n = (v.thirdParty as Obj | undefined)?.cardmarket; if (typeof n === 'number') cardmarketIds.add(n); }
    }
  }
  let categories: string[] = [];
  for (const kind of ['singles', 'nonsingles']) {
    const url = `https://downloads.s3.cardmarket.com/productCatalog/productList/products_${kind}_6.json`;
    const raw = await f.fetchJson('cardmarket', url) as { products: Obj[] };
    const chosen = new Map<unknown, Obj>();
    if (kind === 'singles') { for (const p of raw.products) if (cardmarketIds.has(p.idProduct as number)) chosen.set(p.idProduct, p); }
    if (kind === 'nonsingles') {
      categories = [...new Set(raw.products.map(p => String(p.categoryName)))].sort();
      for (const category of categories) { const p = raw.products.find(p => p.categoryName === category)!; chosen.set(p.idProduct, p); }
    }
    for (const p of raw.products) { if (chosen.size >= 20) break; chosen.set(p.idProduct, p); }
    responses[url] = { products: [...chosen.values()].slice(0, 20).map(p => pick(p, ['idProduct', 'name', 'idExpansion', 'categoryName'])) };
  }
  const dir = resolve('modules/games/pokemon/fixtures'); await mkdir(dir, { recursive: true });
  await writeFile(resolve(dir, 'responses.json'), JSON.stringify(responses, null, 2) + '\n');
  await writeFile(resolve(dir, 'recording.json'), JSON.stringify({ recordedAt: new Date().toISOString(), sets: ['base1', enOnly.id], excludedSet: 'A1', cards: details, cardmarketLists: { singles: 20, nonsingles: 20 }, categories, fieldPaths: ['serie.id (set detail, absent from set list)', 'thirdParty.cardmarket', 'variants_detailed[].thirdParty.cardmarket', 'variants_detailed[].stamp[] (1st-edition)'], syntheticCases: 'Stem thirdParty.cardmarket is tested with an explicitly synthetic fixture in loader.test.ts.' }, null, 2) + '\n');
  console.log(JSON.stringify({ sets: 2, pocket: 1, cards: details, categories: categories.length }));
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
