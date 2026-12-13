import { gameManifestSchema } from '../../../src/core/modules/game-manifest';
export const manifest = gameManifestSchema.parse({
  // Spec Digimon und Vanguard §2.3 (TCG-16): sealed only, no singles (Cardmarket names carry no card code).
  // URL keys from the public web archive index of cardmarket.com (2026-11-24); Decksets have no recorded URL key.
  // priceSize scaled from the Riftbound measurement (1,862 products: 0.6 MB, 45 MB a year) to 513 sealed products (2026-11-24).
  id: 'vanguard', kind: 'sealed', names: { de: 'Cardfight!! Vanguard', en: 'Cardfight!! Vanguard' }, priceSize: { initial: 0.2, perYear: 12 }, languages: ['en', 'ja'],
  sources: { cardmarket: { idGame: 8, urlGame: 'Vanguard', urlCategories: { 'Boosters': 'booster', 'Booster-Boxes': 'display', 'Trial-Decks': 'deck', 'Start-Decks': 'deck', 'Legend-Decks': 'deck' } } }, primarySource: 'cardmarket',
  sealedPriceKeys: [{ source: 'cardmarket', field: 'trend' }], priceReferences: [{ source: 'cardmarket', field: 'trend', base: 'avg30', confirm: 'avg7' }],
  sealedCategories: { source: 'cardmarket', map: {
    'Cardfight!! Vanguard Booster': 'booster', // Sealed booster pack.
    'Cardfight!! Vanguard Booster Box': 'display', // Sealed booster display.
    'Cardfight!! Vanguard Trial Deck': 'deck', // Sealed preconstructed deck.
    'Cardfight!! Vanguard Start Decks': 'deck', // Sealed preconstructed deck.
    'Cardfight!! Vanguard Legend Decks': 'deck', // Sealed preconstructed deck.
    'Cardfight!! Vanguard Decksets': 'box_collection', // Sealed deck set in a box.
    // CFV Set is an assembled set of cards; Cardfight!! Vanguard Lots are assembled lots.
  } },
});
