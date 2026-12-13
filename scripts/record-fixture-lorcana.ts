import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createSourceFetcher } from '../src/core/catalog/fetch';
import { lorcanajson } from '../modules/sources/lorcanajson';
import { cardmarket } from '../modules/sources/cardmarket';
type Card = { id: number; setCode: string; number?: number; variant?: string; promoGrouping?: string; foilTypes: string[]; externalLinks?: { cardmarketId?: number } };
async function main() {
  const f = createSourceFetcher({ sources: [lorcanajson, cardmarket], cacheDir: resolve(tmpdir(), 'packbinder-fixture-recorder'), version: '0.1.0', signal: new AbortController().signal });
  const enUrl = 'https://lorcanajson.org/files/current/en/allCards.json'; const deUrl = enUrl.replace('/en/', '/de/');
  const en = await f.fetchJson('lorcanajson', enUrl) as { sets: Record<string, unknown>; cards: Card[] };
  const de = await f.fetchJson('lorcanajson', deUrl) as { cards: Card[] };
  const selected = [en.cards.find(c => c.number === 4 && c.variant === 'a'), en.cards.find(c => c.number === 4 && c.variant === 'b'), en.cards.find(c => c.promoGrouping), en.cards.find(c => !c.foilTypes.includes('None')), en.cards.find(c => !c.externalLinks?.cardmarketId), en.cards.find(c => c.id === 3551)];
  if (selected.some(c => !c) || new Set(selected.map(c => c!.id)).size !== 6) throw Error('Fixture cases require explicit selection update');
  const safeIds = (c: Card) => ({ id: c.id, setCode: c.setCode, ...(c.externalLinks?.cardmarketId ? { externalLinks: { cardmarketId: c.externalLinks.cardmarketId } } : {}) });
  // Only IDs cross this boundary. EVERY content value below is authored, never copied.
  const cards = selected.map((c, i) => ({ ...safeIds(c!), fullName: `Synthetic EN ${i + 1}`, rarity: 'Synthetic Rare',
    ...(i !== 5 ? { number: i < 2 ? 4 : 20 + i } : {}), ...(i < 2 ? { variant: i === 0 ? 'a' : 'b' } : {}), ...(i === 2 ? { promoGrouping: 'Synthetic-Promo' } : {}), foilTypes: i === 3 ? ['Silver'] : ['None', 'Silver'] }));
  const sets = Object.fromEntries([...new Set(cards.map(c => c.setCode))].map(code => [code, { name: `Synthetic Set ${code}`, releaseDate: '2000-01-01', type: 'Synthetic Set' }]));
  const responses: Record<string, unknown> = { [enUrl]: { sets, cards }, [deUrl]: { cards: selected.filter(c => de.cards.some(d => d.id === c!.id)).map((c, i) => ({ ...safeIds(c!), fullName: `Synthetic DE ${i + 1}` })) } };
  const ids = new Set(cards.flatMap(c => c.externalLinks?.cardmarketId ? [c.externalLinks.cardmarketId] : []));
  let categories: string[] = [];
  for (const kind of ['singles', 'nonsingles']) {
    const url = `https://downloads.s3.cardmarket.com/productCatalog/productList/products_${kind}_19.json`;
    const raw = await f.fetchJson('cardmarket', url) as { products: Record<string, unknown>[] };
    const chosen = new Map<unknown, Record<string, unknown>>();
    if (kind === 'singles') { for (const p of raw.products) if (ids.has(p.idProduct as number)) chosen.set(p.idProduct, p); }
    if (kind === 'nonsingles') {
      categories = [...new Set(raw.products.map(p => String(p.categoryName)))].sort();
      for (const category of categories) { const p = raw.products.find(p => p.categoryName === category)!; chosen.set(p.idProduct, p); }
    }
    for (const p of raw.products) { if (chosen.size >= 30) break; chosen.set(p.idProduct, p); }
    responses[url] = { products: [...chosen.values()].slice(0, 30).map((p, i) => ({ idProduct: p.idProduct, ...(p.idExpansion !== undefined ? { idExpansion: p.idExpansion } : {}), ...(kind === 'nonsingles' ? { name: `Synthetic Sealed ${i + 1}`, categoryName: `Synthetic Category ${categories.indexOf(String(p.categoryName))}` } : {}) })) };
  }
  const dir = resolve('modules/games/lorcana/fixtures'); await mkdir(dir, { recursive: true });
  await writeFile(resolve(dir, 'responses.json'), JSON.stringify(responses, null, 2) + '\n');
  await writeFile(resolve(dir, 'recording.json'), JSON.stringify({ recordedAt: new Date().toISOString(), cards: 6, categories, fieldPaths: ['sets.<setCode>.name', 'sets.<setCode>.releaseDate', 'cards[].id', 'cards[].setCode', 'cards[].fullName', 'cards[].externalLinks.cardmarketId', 'cards[].number', 'cards[].variant', 'cards[].promoGrouping', 'cards[].foilTypes'], synthetic: 'All content authored; only IDs copied. Card 3551 currently has a number; missing-number case deliberately synthetic. Synthetic category indices refer to the Cardmarket category array.' }, null, 2) + '\n');
  console.log(JSON.stringify({ cards: 6, sets: Object.keys(sets).length, cardmarketLists: 2, entriesPerList: 30, categories }));
}
void main().catch(e => { console.error(e); process.exitCode = 1; });
