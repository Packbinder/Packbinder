import { expect, test } from 'vitest';
import cards from './fixtures/cards.json';
import recording from './fixtures/cards-recording.json';
const entries = Object.entries(cards) as [string, unknown][];
const singles = entries.find(([url]) => url.includes('products_singles_18'))?.[1] as { products: { idProduct: number; idExpansion: number; name: string }[] };
const prints = entries.find(([url]) => url.endsWith('/english/index/cards_by_id.json'))?.[1] as Record<string, Record<string, unknown>>;
const packs = entries.find(([url]) => url.endsWith('/english/packs.json'))?.[1] as Record<string, { id: string; title_parts: { title: string; label: string | null } }>;
test('recorded One Piece card fixture covers the cases with synthetic names only', () => {
  expect(singles.products.every(p => p.name.startsWith('Synthetic'))).toBe(true);
  // punk-records: only the three fields the module reads, no names, texts or image links.
  expect(Object.values(prints).every(p => Object.keys(p).sort().join() === 'card_id,pack_id,rarity')).toBe(true);
  expect(Object.values(packs).every(p => p.title_parts.title.startsWith('Synthetic') && !('raw_title' in p))).toBe(true);
  for (const key of ['unique', 'spaced', 'multi', 'ambiguous', 'missing', 'noCode', 'rule2', 'rule2NonEnglish', 'fallback'])
    expect((recording.cases as Record<string, unknown[]>)[key]?.length, key).toBeGreaterThan(0);
  expect((recording.cases.multi as string[]).length).toBeGreaterThanOrEqual(3);
  expect(singles.products.some(p => /\(\s+[A-Z]/.test(p.name))).toBe(true);
});
