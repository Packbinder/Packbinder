import { expect, test } from 'vitest';
import { gameModules } from '../../../src/core/modules/games';
import { cardmarket } from './index';
const examples = [
  ['pokemon', 'Pokemon', '/en/Pokemon/Products/Blisters/Chespin-Pin-3-Pack-Blister'],
  ['magic', 'Magic', '/en/Magic/Products/Booster-Boxes/Dragons-of-Tarkir-Booster-Box'],
  ['lorcana', 'Lorcana', '/en/Lorcana/Products/Booster-Boxes/Shimmering-Skies-Booster-Box'],
  ['one-piece', 'OnePiece', '/en/OnePiece/Products/Booster-Boxes/Carrying-on-his-Will-Booster-Box'],
  ['riftbound', 'Riftbound', '/en/Riftbound/Products/Box-Sets/Proving-Grounds'],
] as const;
test.each(examples)('%s product and fallback links carry account filters', (id, gameKey, path) => {
  expect(gameModules().find(g => g.manifest.id === id)?.manifest.sources.cardmarket.urlGame).toBe(gameKey);
  expect(cardmarket.productLink!({ path, name: 'Synthetic & name', gameKey, country: 'DE', language: 'en', minCondition: 'NM' })).toBe(`https://www.cardmarket.com${path}?sellerCountry=7&language=1&minCondition=2`);
  expect(cardmarket.productLink!({ name: 'Synthetic & name', gameKey, country: 'DE', language: 'en', minCondition: 'NM' })).toBe(`https://www.cardmarket.com/en/${gameKey}/Products/Search?searchString=Synthetic+%26+name&sellerCountry=7&language=1&minCondition=2`);
});
test('unknown country has no seller filter; language and condition map separately; sealed has no card condition', () => {
  const link = (country: string, language: string, minCondition: string) => cardmarket.productLink!({ gameKey: 'Magic', name: 'Synthetic', country, language, minCondition });
  expect(link('US', 'de', 'EX')).toBe('https://www.cardmarket.com/en/Magic/Products/Search?searchString=Synthetic&language=3&minCondition=3');
  expect(link('FR', 'ja', 'sealed')).toBe('https://www.cardmarket.com/en/Magic/Products/Search?searchString=Synthetic&sellerCountry=12&language=7');
});
test('foreign or malformed paths use search and cannot redirect to another host or game', () => {
  for (const path of ['//evil.test/product', '/en/Pokemon/Products/Boosters/Name', '/en/Magic/Products/Search?searchString=bad', '/en/Magic/Products/Booster-Boxes/Name?language=9#bad']) {
    const url = new URL(cardmarket.productLink!({ path, name: 'Synthetic', gameKey: 'Magic', country: 'DE', language: 'en', minCondition: 'NM' }));
    expect(url.hostname).toBe('www.cardmarket.com'); expect(url.searchParams.get('language')).toBe('1'); expect(url.hash).toBe('');
  }
});

test('learned localized paths and card paths retain their product destination', () => {
  for (const path of ['/de/Pokemon/Products/Box-Sets/Synthetic-Box', '/en/Pokemon/Products/Singles/Base-Set/Synthetic-Card']) {
    const url = new URL(cardmarket.productLink!({ path, name: 'Synthetic', gameKey: 'Pokemon', country: 'DE', language: 'en', minCondition: 'NM' }));
    expect(url.pathname).toBe(path);
    expect(url.searchParams.get('sellerCountry')).toBe('7');
  }
});
