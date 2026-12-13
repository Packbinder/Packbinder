import { expect, test } from 'vitest';
import cards from './fixtures/cards.json';
import recording from './fixtures/cards-recording.json';
const entries = Object.entries(cards) as [string, unknown][];
const singles = entries.find(([url]) => url.includes('products_singles_17'))?.[1] as { products: { idProduct: number; idExpansion: number; name: string }[] };
const api = entries.find(([url]) => url.startsWith('https://digimoncard.io/api-public/'))?.[1] as Record<string, unknown>[];
test('recorded Digimon card fixture covers the cases with synthetic names only', () => {
  expect(singles.products.every(p => p.name.startsWith('Synthetic'))).toBe(true);
  // digimoncard.io: only the three fields the module reads, no names, texts or image links; set names authored.
  expect(api.every(c => Object.keys(c).sort().join() === 'id,rarity,set_name')).toBe(true);
  expect(api.every(c => (c.set_name as string[]).every(s => s.startsWith('Synthetic')))).toBe(true);
  for (const key of ['unique', 'lower', 'multi', 'unknown', 'missing', 'noCode', 'rule2', 'fallback'])
    expect((recording.cases as Record<string, unknown[]>)[key]?.length, key).toBeGreaterThan(0);
  expect(recording.cases.multi.length).toBeGreaterThanOrEqual(3);
  expect(api.some(c => (c.set_name as string[]).length > 1)).toBe(true);
});
