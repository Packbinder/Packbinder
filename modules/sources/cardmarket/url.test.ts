import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { gameModules } from '../../../src/core/modules/games';
import { cardmarket } from './index';
const games = ['pokemon', 'magic', 'lorcana', 'one-piece', 'riftbound'];
for (const gameId of games) {
  const examples = JSON.parse(readFileSync(`modules/sources/cardmarket/fixtures/urls/${gameId}.json`, 'utf8')) as { url: string; idProduct: string; name: string; categoryName: string }[];
  test.each(examples)(`${gameId}: $name URL and export-list ID`, async example => {
    const manifest = gameModules().find(g => g.manifest.id === gameId)!.manifest; const config = manifest.sources.cardmarket;
    const parsed = cardmarket.parseProductUrl!(example.url)!; expect(parsed.gameKey).toBe(config.urlGame); expect(cardmarket.slugify!(example.name)).toBe(parsed.productSlug);
    expect((config.urlCategories as Record<string, string>)[parsed.categoryKey]).toBe(manifest.sealedCategories.map[example.categoryName]);
    const list = await cardmarket.cachedProductList!({ signal: new AbortController().signal, readCachedJson: async () => ({ products: examples.map(e => ({ idProduct: Number(e.idProduct), name: e.name, categoryName: e.categoryName })) }) }, config);
    const matches = list!.filter(p => cardmarket.slugify!(p.name) === parsed.productSlug && manifest.sealedCategories.map[p.category] === (config.urlCategories as Record<string, string>)[parsed.categoryKey]);
    expect(matches.map(m => m.externalId)).toEqual([example.idProduct]);
  });
}
test('URL parsing ignores query and fragment, rejects unsafe hosts and accepts card paths only as untrusted shapes', () => {
  expect(cardmarket.parseProductUrl!('https://www.cardmarket.com/en/Pokemon/Products/Box-Sets/Synthetic-Box?language=1#fragment')).toEqual({ gameKey: 'Pokemon', categoryKey: 'Box-Sets', productSlug: 'Synthetic-Box' });
  for (const url of ['https://evil.test/en/Pokemon/Products/Box-Sets/Name', 'https://www.cardmarket.com.evil.test/en/Pokemon/Products/Box-Sets/Name', 'http://www.cardmarket.com/en/Pokemon/Products/Box-Sets/Name', 'https://user@www.cardmarket.com/en/Pokemon/Products/Box-Sets/Name', 'https://www.cardmarket.com:444/en/Pokemon/Products/Box-Sets/Name']) expect(cardmarket.parseProductUrl!(url)).toBeNull();
  expect(cardmarket.parseProductUrl!('https://www.cardmarket.com/en/Pokemon/Products/Singles/Base-Set/Name')).toMatchObject({ categoryKey: 'Singles', productSlug: 'Name' });
});

test('archived Japanese paths cannot be inferred from current Non-English product names', async () => {
  const examples = JSON.parse(readFileSync('modules/sources/cardmarket/fixtures/urls/counterexamples.json', 'utf8')) as { url: string; name: string; candidateId: string; idProduct: null }[];
  for (const example of examples) {
    const parsed = cardmarket.parseProductUrl!(example.url)!;
    expect(cardmarket.slugify!(example.name)).not.toBe(parsed.productSlug);
    const list = await cardmarket.cachedProductList!({ signal: new AbortController().signal, readCachedJson: async () => ({ products: [{ idProduct: Number(example.candidateId), name: example.name, categoryName: parsed.categoryKey === 'Boosters' ? 'One Piece Booster' : 'One Piece Booster Boxes' }] }) }, { idGame: 18 });
    expect(list!.find(p => cardmarket.slugify!(p.name) === parsed.productSlug)?.externalId ?? null).toBe(example.idProduct);
  }
});

test('Cyberpunk uses search links until public archive paths can be verified', () => {
  const manifest = gameModules().find(g => g.manifest.id === 'cyberpunk')!.manifest;
  expect(manifest.sources.cardmarket.urlCategories).toEqual({});
  expect(cardmarket.productLink!({ gameKey: String(manifest.sources.cardmarket.urlGame), name: 'Synthetic Box', country: 'DE', language: 'en', minCondition: 'NM' })).toContain('/Cyberpunk/Products/Search?');
});

test('Yu-Gi-Oh uses search links without verified archive paths',()=>{
 const m=gameModules().find(g=>g.manifest.id==='yugioh')!.manifest;
 expect(m.sources.cardmarket.urlCategories).toEqual({});
 expect(cardmarket.productLink!({gameKey:String(m.sources.cardmarket.urlGame),name:'Synthetic Booster',country:'DE',language:'en',minCondition:'NM'})).toContain('/YuGiOh/Products/Search?');
});
