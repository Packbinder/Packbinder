import { expect, test } from 'vitest';
import { vanguard } from './loader';
import { modules } from '../index';
import responses from './fixtures/responses.json';
import recording from './fixtures/recording.json';
import { collect, moduleContext } from '../../../tests/helpers/module-context';
// Spec Digimon und Vanguard §2.3: Cardfight!! Vanguard as sealed only, six Cardmarket categories, no assembled sets and no lots.
test('Vanguard is a registered sealed game with the six Cardmarket categories and no cards', () => {
  expect(modules).toContain(vanguard);
  expect(vanguard.manifest).toMatchObject({ id: 'vanguard', kind: 'sealed', names: { de: 'Cardfight!! Vanguard', en: 'Cardfight!! Vanguard' }, languages: ['en', 'ja'], primarySource: 'cardmarket', variants: [], priceKeys: {} });
  expect(vanguard.manifest.sources.cardmarket.idGame).toBe(8);
  expect(vanguard.manifest.sealedCategories.map).toEqual({
    'Cardfight!! Vanguard Booster': 'booster', 'Cardfight!! Vanguard Booster Box': 'display', 'Cardfight!! Vanguard Trial Deck': 'deck',
    'Cardfight!! Vanguard Start Decks': 'deck', 'Cardfight!! Vanguard Legend Decks': 'deck', 'Cardfight!! Vanguard Decksets': 'box_collection',
  });
  expect(vanguard.manifest.sealedPriceKeys).toEqual([{ source: 'cardmarket', field: 'trend' }]);
  expect(vanguard.manifest.priceReferences).toEqual([{ source: 'cardmarket', field: 'trend', base: 'avg30', confirm: 'avg7' }]);
});
test('Vanguard leaves out the recorded CFV Set and lots', async () => {
  // Every recorded category is either mapped or one of the two excluded ones.
  expect(recording.categories.filter(c => !vanguard.manifest.sealedCategories.map[c])).toEqual(['CFV Set', 'Cardfight!! Vanguard Lots']);
  const products = Object.values(responses)[0].products;
  const excluded = products.filter(p => p.categoryName === 'CFV Set' || p.categoryName === 'Cardfight!! Vanguard Lots');
  expect(excluded.length).toBeGreaterThan(0);
  const rows = await collect(vanguard, moduleContext(responses).ctx);
  expect(rows.length).toBe(products.length - excluded.length);
  expect(rows.some(r => r.type === 'sealed' && excluded.some(p => String(p.idProduct) === r.keys[0].externalId))).toBe(false);
});
