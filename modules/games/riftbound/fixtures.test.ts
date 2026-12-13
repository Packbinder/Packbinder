import { expect, test } from 'vitest';
import cards from './fixtures/cards.json';
import recording from './fixtures/cards-recording.json';
type Print = { id: string; name: string; subtitle?: string; publicCode: string; set: { value: { id: string } }; cardType: { type: { id: string }[] }; tags?: { tags: string[] }; [k: string]: unknown };
const pages = Object.entries(cards).filter(([url]) => url.includes('riftbound_gallery_cards')).map(([, page]) => page as { data: Print[]; metadata: { totalItems: number } });
const singles = Object.entries(cards).find(([url]) => url.includes('products_singles_22'))![1] as { products: { idProduct: number; idExpansion: number; name: string }[] };
const prints = pages.flatMap(p => p.data);
test('recorded card fixture covers the matching cases with synthetic names only', () => {
  expect(pages.length).toBeGreaterThanOrEqual(2);
  expect(prints.every(p => p.name.startsWith('Synthetic') && (!p.subtitle || p.subtitle.startsWith('Synthetic')))).toBe(true);
  expect(singles.products.every(p => p.name.startsWith('Synthetic'))).toBe(true);
  for (const field of ['cardImage', 'text', 'illustrator', 'effect']) expect(prints.some(p => field in p)).toBe(false);
  expect(prints.some(p => p.cardType.type[0]?.id === 'legend' && p.tags?.tags.length)).toBe(true);
  expect(prints.some(p => p.subtitle)).toBe(true);
  expect(prints.some(p => /a\//.test(p.publicCode)) && prints.some(p => /\*\//.test(p.publicCode))).toBe(true);
  for (const key of ['unique', 'legend', 'fallback', 'multi', 'token', 'promo']) expect((recording.cases as Record<string, unknown[]>)[key]?.length, key).toBeGreaterThan(0);
  expect(singles.products.some(p => p.idExpansion === 6322)).toBe(true);
});
