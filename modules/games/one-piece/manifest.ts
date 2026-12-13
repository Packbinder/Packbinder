import { gameManifestSchema } from '../../../src/core/modules/game-manifest';
export const manifest = gameManifestSchema.parse({
  // Spec One Piece mit Einzelkarten (TCG-13): Cardmarket singles as cards, rarity from punk-records; sealed unchanged.
  id: 'one-piece', kind: 'full', names: { de: 'One Piece', en: 'One Piece' }, priceSize: { initial: 2.3, perYear: 45 }, languages: ['en', 'ja'], sources: { cardmarket: { idGame: 18, urlGame: 'OnePiece', urlCategories: { 'Boosters': 'booster', 'Booster-Boxes': 'display', 'Preconstructed-Decks': 'deck', 'Promo-Products': 'box_collection' } }, punkrecords: {} }, primarySource: 'cardmarket',
  variants: [{ id: 'normal', names: { de: 'Normal', en: 'Normal' } }], priceKeys: { normal: [{ source: 'cardmarket', field: 'trend' }] },
  sealedPriceKeys: [{ source: 'cardmarket', field: 'trend' }], priceReferences: [{ source: 'cardmarket', field: 'trend', base: 'avg30', confirm: 'avg7' }], sealedCategories: { source: 'cardmarket', map: {
    'One Piece Booster': 'booster', // Sealed booster pack.
    'One Piece Booster Boxes': 'display', // Sealed booster display.
    'One Piece Preconstructed Decks': 'deck', // Sealed starter deck.
    'One Piece Promo Products': 'box_collection', // Sealed promotional product.
    // One Piece Lots are assembled lots, not sealed products.
  } },
});
