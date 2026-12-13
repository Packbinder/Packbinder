import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createSourceFetcher } from '../src/core/catalog/fetch';
import { punkrecords } from '../modules/sources/punkrecords';
import { cardmarket } from '../modules/sources/cardmarket';
import { cardsUrl, packsUrl, productCode } from '../modules/games/one-piece/loader';
// Records the One Piece card fixture (TCG-13): real product IDs, expansions, codes, pack IDs and rarities; every name is authored.
// Raw responses stay in the temporary cache. The sealed list stays in responses.json (scripts/record-fixture-sealed.ts).
type Product = { idProduct: number; idExpansion: number; name: string };
type PunkPrint = { card_id: string; pack_id: string; rarity: string };
type Pack = { id: string; title_parts: { title: string; label: string | null } };
const singlesUrl = 'https://downloads.s3.cardmarket.com/productCatalog/productList/products_singles_18.json';
const f = createSourceFetcher({ sources: [punkrecords, cardmarket], cacheDir: resolve(tmpdir(), 'packbinder-fixture-recorder'), version: '0.1.0', signal: new AbortController().signal });
async function main() {
  const singles = (await f.fetchJson('cardmarket', singlesUrl) as { products: Product[] }).products;
  const prints = await f.fetchJson('punkrecords', cardsUrl) as Record<string, PunkPrint>;
  const packs = await f.fetchJson('punkrecords', packsUrl) as Record<string, Pack>;
  const printsOf = new Map<string, PunkPrint[]>();
  for (const p of Object.values(prints)) { const base = p.card_id.split('_')[0]; printsOf.set(base, [...printsOf.get(base) ?? [], p]); }
  const rarities = (code: string) => new Set((printsOf.get(code) ?? []).map(p => p.rarity));
  const inExp = (exp: number) => singles.filter(p => p.idExpansion === exp);
  const perCode = (ps: Product[]) => { const m = new Map<string, Product[]>(); for (const p of ps) { const c = productCode(p.name); if (c) m.set(c, [...m.get(c) ?? [], p]); } return m; };
  const need = <T>(value: T | undefined, what: string): T => { if (value === undefined) throw Error('Missing fixture case: ' + what); return value; };
  // Expansion 5229 (Romance Dawn, table name and sealed in responses.json): unique, several products per code, ambiguous rarity, no code.
  const rd = perCode(inExp(5229));
  const unique = need([...rd].find(([c, ps]) => ps.length === 1 && rarities(c).size === 1), 'unique')[1];
  const multi = need([...rd].find(([c, ps]) => ps.length >= 3 && rarities(c).size === 1), 'multi')[1].slice(0, 3);
  const ambiguous = need([...rd].find(([c, ps]) => ps.length === 1 && rarities(c).size === 2), 'ambiguous')[1];
  const noCode = need(inExp(5229).find(p => !productCode(p.name)), 'noCode');
  const spaced = need(singles.find(p => p.idExpansion === 5427 && /\(\s+[A-Z]/.test(p.name)), 'spaced');
  const missing = need(singles.find(p => p.idExpansion === 5230 && productCode(p.name) && !printsOf.has(productCode(p.name)!)), 'missing');
  // Rule 2: 6678 has neither table entry nor sealed; 5484 has only Non-English sealed (its table entry is left out in the loader test).
  const rule2 = inExp(6678);
  const rule2NonEnglish = inExp(5484).filter(p => productCode(p.name)?.startsWith('OP01-')).slice(0, 4);
  // Fallback: 5244 spreads its codes over several packs.
  const fallback = inExp(5244).filter(p => productCode(p.name));
  const cases: Record<string, Product[]> = { unique, multi, ambiguous, noCode: [noCode], spaced: [spaced], missing: [missing], rule2, rule2NonEnglish, fallback };
  let n = 0; const products: Product[] = []; const seen = new Set<number>();
  for (const ps of Object.values(cases)) for (const p of ps) {
    if (seen.has(p.idProduct)) continue; seen.add(p.idProduct);
    // Keep the code exactly as written (`( ST11-001)`), author the name in front of it.
    const code = p.name.match(/\(\s*[A-Z]{1,4}\d{0,2}-\d{2,3}\)\s*$/)?.[0];
    products.push({ idProduct: p.idProduct, idExpansion: p.idExpansion, name: `Synthetic Card ${n++}${code ? ' ' + code : ''}` });
  }
  const codes = new Set(products.flatMap(p => productCode(p.name) ?? []));
  const keptPrints = Object.fromEntries([...codes].sort().flatMap(c => printsOf.get(c) ?? []).map(p => [p.card_id, { card_id: p.card_id, pack_id: p.pack_id, rarity: p.rarity }]));
  const packIds = [...new Set(Object.values(keptPrints).map(p => p.pack_id))].sort();
  const keptPacks = Object.fromEntries(packIds.map((id, i) => [id, { id, title_parts: { title: `Synthetic Pack ${i}`, label: packs[id]?.title_parts.label ?? null } }]));
  const dir = resolve('modules/games/one-piece/fixtures'); await mkdir(dir, { recursive: true });
  await writeFile(resolve(dir, 'cards.json'), JSON.stringify({ [singlesUrl]: { products }, [cardsUrl]: keptPrints, [packsUrl]: keptPacks }, null, 2) + '\n');
  await writeFile(resolve(dir, 'cards-recording.json'), JSON.stringify({ recordedAt: new Date().toISOString(), cases: Object.fromEntries(Object.entries(cases).map(([k, ps]) => [k, ps.map(p => String(p.idProduct))])),
    synthetic: 'Only product IDs, expansions, codes, pack IDs, pack labels and rarities retained. Card and pack names authored.' }, null, 2) + '\n');
  console.log(JSON.stringify({ products: products.length, prints: Object.keys(keptPrints).length, packs: packIds.length }));
}
void main().catch(e => { console.error(e); process.exitCode = 1; });
