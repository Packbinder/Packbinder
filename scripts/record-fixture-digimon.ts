import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createSourceFetcher } from '../src/core/catalog/fetch';
import { digimoncardio } from '../modules/sources/digimoncardio';
import { cardmarket } from '../modules/sources/cardmarket';
import { cardsUrl, productCode, setName } from '../modules/games/digimon/loader';
import { expansions } from '../modules/games/digimon/expansions';
// Records the Digimon card fixture (TCG-16): real product IDs, expansions, codes and rarities; every card and set name is authored.
// Raw responses stay in the temporary cache. The sealed list stays in responses.json (scripts/record-fixture-sealed.ts digimon).
type Product = { idProduct: number; idExpansion: number; name: string };
type ApiCard = { id: string; rarity: string; set_name: string[] };
const singlesUrl = 'https://downloads.s3.cardmarket.com/productCatalog/productList/products_singles_17.json';
const f = createSourceFetcher({ sources: [digimoncardio, cardmarket], cacheDir: resolve(tmpdir(), 'packbinder-fixture-recorder'), version: '0.1.0', signal: new AbortController().signal });
async function main() {
  const singles = (await f.fetchJson('cardmarket', singlesUrl) as { products: Product[] }).products;
  const api = new Map((await f.fetchJson('digimoncardio', cardsUrl) as ApiCard[]).map(c => [c.id, c]));
  const inExp = (exp: number) => singles.filter(p => p.idExpansion === exp);
  const perCode = (ps: Product[]) => { const m = new Map<string, Product[]>(); for (const p of ps) { const c = productCode(p.name); if (c) m.set(c, [...m.get(c) ?? [], p]); } return m; };
  const need = <T>(value: T | undefined, what: string): T => { if (value === undefined) throw Error('Missing fixture case: ' + what); return value; };
  const rarity = (c: string) => api.get(c)?.rarity ?? '';
  // Expansion 4990 (table name, sealed in responses.json): unique code in capitals, unique code in small letters, several products per code.
  const gl = perCode(inExp(4990));
  const unique = need([...gl].find(([c, ps]) => ps.length === 1 && /^(C|U|R|SR|SEC|P|UR)$/.test(rarity(c))), 'unique')[1];
  const lower = need([...gl].find(([c, ps]) => ps.length === 1 && /^[a-z]+$/.test(rarity(c))), 'lower')[1];
  const multi = need([...gl].find(([c, ps]) => ps.length >= 3 && /^[A-Z]+$/.test(rarity(c))), 'multi')[1].slice(0, 3);
  const unknown = need(singles.find(p => rarity(productCode(p.name) ?? '') === 'Unknown'), 'unknown');
  const missing = need(singles.find(p => productCode(p.name) && !api.has(productCode(p.name)!)), 'missing');
  const noCode = need(singles.find(p => !productCode(p.name)), 'noCode');
  // Rule 2: 5251 has no table entry; four codes of its leading set, one of them listed in several sets.
  const leading = setName('5251', [...perCode(inExp(5251)).keys()], api, {}).name;
  const voters = [...perCode(inExp(5251))].filter(([c, ps]) => ps.length === 1 && api.get(c)?.set_name.includes(leading));
  const rule2 = [need(voters.find(([c]) => api.get(c)!.set_name.length > 1), 'several sets')[1][0], ...voters.filter(([c]) => api.get(c)!.set_name.length === 1).slice(0, 3).map(([, ps]) => ps[0])];
  // Fallback: 4985 (sealed in responses.json, no table entry) spreads its codes over several sets.
  const fallback = inExp(4985);
  const cases: Record<string, Product[]> = { unique, lower, multi, unknown: [unknown], missing: [missing], noCode: [noCode], rule2, fallback };
  let n = 0; const products: Product[] = []; const seen = new Set<number>();
  for (const ps of Object.values(cases)) for (const p of ps) {
    if (seen.has(p.idProduct)) continue; seen.add(p.idProduct);
    const code = p.name.match(/\(\s*[A-Z0-9]{1,6}-\d{2,3}\)\s*$/)?.[0];
    products.push({ idProduct: p.idProduct, idExpansion: p.idExpansion, name: `Synthetic Card ${n++}${code ? ' ' + code : ''}` });
  }
  const kept = [...new Set(products.flatMap(p => productCode(p.name) ?? []))].sort().flatMap(c => api.get(c) ?? []);
  const sets = [...new Set(kept.flatMap(c => c.set_name))].sort(); const synthetic = new Map(sets.map((s, i) => [s, `Synthetic Set ${i}`]));
  const cards = kept.map(c => ({ id: c.id, rarity: c.rarity, set_name: c.set_name.map(s => synthetic.get(s)!) }));
  const check = (exp: string, ps: Product[]) => setName(exp, ps.flatMap(p => productCode(p.name) ?? []), new Map(cards.map(c => [c.id, c])), expansions);
  if (check('5251', rule2).origin !== 'digimoncardio' || check('4985', fallback).origin !== 'packbinder' || check('4990', unique).origin !== 'cardmarket') throw Error('Set name rules not covered');
  const dir = resolve('modules/games/digimon/fixtures'); await mkdir(dir, { recursive: true });
  await writeFile(resolve(dir, 'cards.json'), JSON.stringify({ [singlesUrl]: { products }, [cardsUrl]: cards }, null, 2) + '\n');
  await writeFile(resolve(dir, 'cards-recording.json'), JSON.stringify({ recordedAt: new Date().toISOString(), cases: Object.fromEntries(Object.entries(cases).map(([k, ps]) => [k, ps.map(p => String(p.idProduct))])),
    synthetic: 'Only product IDs, expansions, codes and rarities retained. Card and set names authored.' }, null, 2) + '\n');
  console.log(JSON.stringify({ products: products.length, cards: cards.length, sets: sets.length }));
}
void main().catch(e => { console.error(e); process.exitCode = 1; });
