import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createSourceFetcher } from '../src/core/catalog/fetch';
import { riotgallery } from '../modules/sources/riotgallery';
import { cardmarket } from '../modules/sources/cardmarket';
import { expansions } from '../modules/games/riftbound/expansions';
// Records the Riftbound card fixture (TCG-13): real IDs, numbers, sets, rarities and card types; every name is authored.
// Raw responses stay in the temporary cache. The sealed list stays in responses.json (scripts/record-fixture-sealed.ts).
type Print = { id: string; collectorNumber: number; name: string; subtitle?: string; publicCode: string; set: { label: string; value: { id: string; label: string } };
  cardType: { label: string; type: { id: string; label: string }[] }; rarity: { label: string; value: { id: string; label: string } }; tags?: { label: string; tags: string[] } };
type Product = { idProduct: number; idExpansion: number; name: string };
const galleryUrl = (from: number) => `https://content.publishing.riotgames.com/publishing-content/v2.0/public/channel/riftbound_website/list/riftbound_gallery_cards?locale=en_US&from=${from}&limit=2000`;
const normalizeName = (s: string) => s.normalize('NFKC').replace(/[‐‑‒–—−]/g, '-').replace(/[‘’ʼ]/g, "'").replace(/\s+/g, ' ').trim().toLowerCase();
const f = createSourceFetcher({ sources: [riotgallery, cardmarket], cacheDir: resolve(tmpdir(), 'packbinder-fixture-recorder'), version: '0.1.0', signal: new AbortController().signal });
const isLegend = (p: Print) => p.cardType.type[0]?.id === 'legend';
function names(p: Print) {
  const tag = p.tags?.tags[0];
  const primary = p.subtitle ? `${p.name}, ${p.subtitle}` : isLegend(p) && tag ? `${tag}, ${p.name}` : p.name;
  return primary === p.name ? [primary] : [primary, p.name];
}
async function main() {
  const byId = new Map<string, Print>();
  for (let from = 0, total = 1; from < total; from += 2000) {
    const page = await f.fetchJson('riotgallery', galleryUrl(from)) as { data: Print[]; metadata: { totalItems: number } };
    total = page.metadata.totalItems; for (const p of page.data) byId.set(p.id, p);
  }
  const prints = [...byId.values()];
  const singles = (await f.fetchJson('cardmarket', 'https://downloads.s3.cardmarket.com/productCatalog/productList/products_singles_22.json') as { products: Product[] }).products;
  const products = new Map<string, Product[]>();
  for (const p of singles) { const code = expansions[String(p.idExpansion)]; if (!code) continue; const k = code + '\0' + normalizeName(p.name); products.set(k, [...products.get(k) ?? [], p]); }
  // Group prints exactly like the loader: first candidate name with a Cardmarket product in the same set.
  const groups = new Map<string, { prints: Print[]; fallback: boolean }>();
  for (const p of prints) {
    const candidates = names(p); const hit = candidates.findIndex(n => products.has(p.set.value.id + '\0' + normalizeName(n)));
    if (hit < 0) continue; const k = p.set.value.id + '\0' + normalizeName(candidates[hit]);
    const g = groups.get(k) ?? { prints: [], fallback: hit === 1 }; g.prints.push(p); groups.set(k, g);
  }
  const entries = [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
  const pick = (test: (k: string, g: { prints: Print[]; fallback: boolean }, cm: Product[]) => boolean) => entries.find(([k, g]) => test(k, g, products.get(k)!));
  const cases = {
    unique: pick((k, g, cm) => k.startsWith('OGN\0') && g.prints.length === 1 && cm.length === 1 && !isLegend(g.prints[0]) && Boolean(g.prints[0].subtitle) && !g.fallback),
    unique2: pick((k, g, cm) => k.startsWith('SFD\0') && g.prints.length === 1 && cm.length === 1 && !g.prints[0].subtitle && !g.fallback),
    legend: pick((k, g, cm) => k.startsWith('OGN\0') && isLegend(g.prints[0]) && g.prints.length === cm.length && g.prints.some(p => p.publicCode.includes('*/'))),
    fallback: pick((_k, g, cm) => g.fallback && g.prints.length === 1 && cm.length === 1),
    multi: pick((k, g, cm) => k.startsWith('OGN\0') && !isLegend(g.prints[0]) && g.prints.length >= 2 && cm.length === g.prints.length && g.prints.some(p => p.publicCode.includes('a/'))),
  };
  for (const [name, c] of Object.entries(cases)) if (!c) throw Error(`Update explicit fixture selection: ${name}`);
  const known = new Set(groups.keys());
  const token = singles.find(p => expansions[String(p.idExpansion)] === 'OGN' && !known.has('OGN\0' + normalizeName(p.name)));
  const promo = singles.find(p => p.idExpansion === 6322);
  if (!token || !promo) throw Error('Update explicit fixture selection: token/promo');
  const outPrints: Print[] = []; const outProducts: Product[] = []; const recorded: Record<string, string[]> = {};
  Object.entries(cases).forEach(([name, c], i) => {
    const [, g] = c!; const legend = isLegend(g.prints[0]);
    const base = { name: legend ? `Synthetic Legend ${i}` : `Synthetic Card ${i}`, subtitle: g.fallback ? `Synthetic Champion ${i}` : g.prints[0].subtitle ? `Synthetic Title ${i}` : undefined };
    for (const p of g.prints) outPrints.push({ id: p.id, collectorNumber: p.collectorNumber, name: base.name, ...(base.subtitle ? { subtitle: base.subtitle } : {}), publicCode: p.publicCode,
      set: { label: p.set.label, value: { id: p.set.value.id, label: `Synthetic Set ${p.set.value.id}` } }, cardType: { label: p.cardType.label, type: p.cardType.type.map(t => ({ id: t.id, label: t.label })) },
      rarity: { label: p.rarity.label, value: { id: p.rarity.value.id, label: p.rarity.value.label } }, ...(p.tags ? { tags: { label: p.tags.label, tags: legend ? [`Synthetic Champion ${i}`] : p.tags.tags.map((_, n) => `Synthetic Tag ${n}`) } } : {}) });
    const cmName = g.fallback ? base.name : base.subtitle ? `${base.name}, ${base.subtitle}` : legend ? `Synthetic Champion ${i}, ${base.name}` : base.name;
    for (const p of products.get(c![0])!) outProducts.push({ idProduct: p.idProduct, idExpansion: p.idExpansion, name: cmName });
    recorded[name.replace(/2$/, '')] = [...recorded[name.replace(/2$/, '')] ?? [], ...g.prints.map(p => p.id)];
  });
  outProducts.push({ idProduct: token.idProduct, idExpansion: token.idExpansion, name: 'Synthetic Token' }, { idProduct: promo.idProduct, idExpansion: promo.idExpansion, name: 'Synthetic Promo' });
  recorded.token = [String(token.idProduct)]; recorded.promo = [String(promo.idProduct)];
  // Deliberately split over two pages with a synthetic total: the fixture alone is partial; the complete case merges the pages in the test.
  const half = Math.ceil(outPrints.length / 2);
  const page = (from: number, data: Print[]) => ({ data, metadata: { from, limit: 2000, totalItems: 2001, totalPages: 2 } });
  const cards = { [galleryUrl(0)]: page(0, outPrints.slice(0, half)), [galleryUrl(2000)]: page(2000, outPrints.slice(half)),
    'https://downloads.s3.cardmarket.com/productCatalog/productList/products_singles_22.json': { products: outProducts.sort((a, b) => a.idProduct - b.idProduct) } };
  const dir = resolve('modules/games/riftbound/fixtures'); await mkdir(dir, { recursive: true });
  await writeFile(resolve(dir, 'cards.json'), JSON.stringify(cards, null, 2) + '\n');
  await writeFile(resolve(dir, 'cards-recording.json'), JSON.stringify({ recordedAt: new Date().toISOString(), galleryTotal: prints.length, singlesTotal: singles.length, cases: recorded,
    synthetic: 'Only IDs, numbers, sets, rarities and card types retained; all names authored. Pagination deliberately split with a synthetic total. Further cases injected in loader tests.' }, null, 2) + '\n');
  console.log(JSON.stringify({ prints: outPrints.length, products: outProducts.length, cases: Object.fromEntries(Object.entries(recorded).map(([k, v]) => [k, v.length])) }));
}
void main().catch(e => { console.error(e); process.exitCode = 1; });
