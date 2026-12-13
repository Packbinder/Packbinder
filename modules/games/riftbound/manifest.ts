import { gameManifestSchema } from '../../../src/core/modules/game-manifest';
export const manifest = gameManifestSchema.parse({
  id: 'riftbound', kind: 'full', names: { de: 'Riftbound', en: 'Riftbound' }, priceSize: { initial: 0.6, perYear: 45 }, languages: ['en'],
  sources: { riotgallery: {}, cardmarket: { idGame: 22, urlGame: 'Riftbound', urlCategories: { 'Boosters': 'booster', 'Booster-Boxes': 'display', 'Champion-Decks': 'deck', 'Box-Sets': 'box_collection' } } }, primarySource: 'riotgallery',
  variants: [{ id: 'normal', names: { de: 'Normal', en: 'Normal' } }],
  // 281 of 1,887 singles carry only a foil trend (Cardmarket guide, 2026-11-23): fall back to trend-foil like Cyberpunk.
  priceKeys: { normal: [{ source: 'cardmarket', field: 'trend' }, { source: 'cardmarket', field: 'trend-foil' }] },
  sealedPriceKeys: [{ source: 'cardmarket', field: 'trend' }],
  priceReferences: [{ source: 'cardmarket', field: 'trend', base: 'avg30', confirm: 'avg7' }, { source: 'cardmarket', field: 'trend-foil', base: 'avg30-foil', confirm: 'avg7-foil' }],
  sealedCategories: { source: 'cardmarket', map: {
    'Riftbound Booster': 'booster', // Sealed booster pack.
    'Riftbound Champion Decks': 'deck', // Sealed preconstructed deck.
    'Riftbound Display': 'display', // Sealed booster display.
    'Riftbound Riftbound Box Sets': 'box_collection', // Source spelling; sealed box collection.
    // RB Set is an assembled set of cards.
  } },
});
