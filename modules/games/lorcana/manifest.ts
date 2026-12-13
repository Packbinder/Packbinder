import { gameManifestSchema } from '../../../src/core/modules/game-manifest';
const usd = { source: 'tcgcsv', field: 'marketPrice' };
export const manifest = gameManifestSchema.parse({
  id: 'lorcana', kind: 'full', names: { de: 'Lorcana', en: 'Lorcana' }, priceSize: { initial: 1.4, perYear: 45 }, sources: { cardmarket: { idGame: 19, urlGame: 'Lorcana', urlCategories: { 'Boosters': 'booster', 'Booster-Boxes': 'display', 'Box-Sets': 'box_collection', 'Gift-Sets': 'box_collection', 'Starter-Decks': 'deck' } }, lorcanajson: {},
    // USD (Spec Preise §7.3): Kategorie laut Recorder; `Holofoil` (Foil-only-Drucke bei TCGplayer) bleibt ohne Preis.
    tcgcsv: { categoryId: 71, subTypes: { Normal: 'normal', 'Cold Foil': 'foil' } } }, primarySource: 'lorcanajson',
  languages: ['en', 'de', 'fr', 'it'], variants: ['normal', 'foil'].map(id => ({ id, names: { de: id, en: id } })),
  priceKeys: { normal: [{ source: 'cardmarket', field: 'trend' }, usd], foil: [{ source: 'cardmarket', field: 'trend-foil' }, usd] }, sealedPriceKeys: [{ source: 'cardmarket', field: 'trend' }], priceReferences: [{ source: 'cardmarket', field: 'trend', base: 'avg30', confirm: 'avg7' }, { source: 'cardmarket', field: 'trend-foil', base: 'avg30-foil', confirm: 'avg7-foil' }],
  sealedCategories: { source: 'cardmarket', map: {
    'Lorcana Booster': 'booster', // Sealed booster pack.
    'Lorcana Booster Boxes': 'display', // Sealed booster display.
    'Lorcana Box Set': 'box_collection', // Sealed boxed collection.
    'Lorcana Gift Set': 'box_collection', // Sealed gift set.
    'Lorcana Starter Decks': 'deck', // Sealed starter deck.
    // Lorcana Lots and Lorcana Sets are assembled cards, not sealed products.
  } },
});
