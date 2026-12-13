import { gameManifestSchema } from '../../../src/core/modules/game-manifest';
const usd = { source: 'tcgcsv', field: 'marketPrice' };
export const manifest = gameManifestSchema.parse({
  id: 'magic', kind: 'full', names: { de: 'Magic: The Gathering', en: 'Magic: The Gathering' }, priceSize: { initial: 36.1, perYear: 604 },
  // Ein Set ist eine Datei (ein Abruf); rund 750 Sets kommen so in etwa acht Tagen nach statt in 75.
  detailsUpgradePerRun: 100,
  sources: { cardmarket: { idGame: 1, urlGame: 'Magic', urlCategories: { 'Boosters': 'booster', 'Booster-Boxes': 'display', 'Bundles': 'etb_bundle', 'Fat-Packs': 'etb_bundle', 'Intro-Packs': 'deck', 'Starter-Decks': 'deck', 'Preconstructed-Decks': 'deck', 'Theme-Deck-Displays': 'display', 'Tournament-Packs': 'deck' } }, mtgjson: {},
    // USD (Spec Preise §7.3): Kategorie laut Recorder, Untertyp → Variante; etched ist ein eigenes Produkt mit Untertyp `Foil`.
    tcgcsv: { categoryId: 1, subTypes: { Normal: 'nonfoil', Foil: 'foil' } } }, primarySource: 'mtgjson', languages: ['en', 'de', 'fr', 'it', 'es', 'pt', 'ja'],
  variants: ['nonfoil', 'foil', 'etched'].map(id => ({ id, names: { de: id, en: id } })),
  priceKeys: { nonfoil: [{ source: 'cardmarket', field: 'trend' }, usd], foil: [{ source: 'cardmarket', field: 'trend-foil' }, usd], etched: [{ source: 'cardmarket', field: 'trend-foil' }, usd] },
  sealedPriceKeys: [{ source: 'cardmarket', field: 'trend' }, usd], priceReferences: [{ source: 'cardmarket', field: 'trend', base: 'avg30', confirm: 'avg7' }, { source: 'cardmarket', field: 'trend-foil', base: 'avg30-foil', confirm: 'avg7-foil' }], sealedCategories: { source: 'cardmarket', map: {
    'Magic Booster': 'booster', // Sealed booster pack.
    'Magic Display': 'display', // Sealed booster display.
    'Magic Fatpack': 'etb_bundle', // Sealed bundle / fat pack.
    'Magic Intropack': 'deck', // Sealed introductory deck.
    'Magic Starter Deck': 'deck', // Sealed starter deck.
    'Magic Theme Deck Display': 'display', // Sealed display of decks.
    'Magic TournamentPack': 'deck', // Sealed tournament pack.
    // Tickets, lots, assembled MtG Sets and unspecific Miscellaneous are excluded.
  } },
  // Token sets contain no card prints; alchemy/treasure_chest are digital-only types.
  // isOnlineOnly additionally excludes online sets of otherwise physical types.
  excludeSets: { field: 'type', values: ['token', 'alchemy', 'treasure_chest'] },
});
