import { gameManifestSchema } from '../../../src/core/modules/game-manifest';
export const manifest = gameManifestSchema.parse({
  // Spec Digimon und Vanguard (TCG-16): Cardmarket singles as cards, rarity and set names from digimoncard.io; sealed from Cardmarket.
  // priceSize scaled from the One Piece measurement (13,450 products: 2.3 MB, 45 MB a year) to 10,019 products (2026-11-24).
  id: 'digimon', kind: 'full', names: { de: 'Digimon', en: 'Digimon' }, priceSize: { initial: 1.7, perYear: 34 }, languages: ['en', 'ja'],
  sources: { cardmarket: { idGame: 17, urlGame: 'Digimon', urlCategories: { 'Boosters': 'booster', 'Booster-Boxes': 'display', 'Starter-Decks': 'deck', 'Promo-Products': 'box_collection' } }, digimoncardio: {} }, primarySource: 'cardmarket',
  variants: [{ id: 'normal', names: { de: 'Normal', en: 'Normal' } }], priceKeys: { normal: [{ source: 'cardmarket', field: 'trend' }] },
  sealedPriceKeys: [{ source: 'cardmarket', field: 'trend' }], priceReferences: [{ source: 'cardmarket', field: 'trend', base: 'avg30', confirm: 'avg7' }], sealedCategories: { source: 'cardmarket', map: {
    'Digimon Booster': 'booster', // Sealed booster pack.
    'Digimon Booster Boxes': 'display', // Sealed booster display.
    'Digimon Starter Decks': 'deck', // Sealed starter deck.
    'Digimon Promo Products': 'box_collection', // Sealed promotional product.
    // Digimon Lots are assembled lots, not sealed products.
  } },
});
