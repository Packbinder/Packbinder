import { gameManifestSchema } from '../../../src/core/modules/game-manifest';
const usd = { source: 'tcgcsv', field: 'marketPrice' };
export const manifest = gameManifestSchema.parse({
  id: 'pokemon', kind: 'full', names: { de: 'Pokémon', en: 'Pokémon' }, priceSize: { initial: 11.9, perYear: 251 }, sources: { cardmarket: { idGame: 6, urlGame: 'Pokemon', urlCategories: { 'Blisters': 'blister', 'Boosters': 'booster', 'Booster-Boxes': 'display', 'Box-Sets': 'box_collection', 'Elite-Trainer-Boxes': 'etb_bundle', 'Tins': 'tin', 'Theme-Decks': 'deck', 'Trainer-Kits': 'deck' } }, tcgdex: {},
    // USD (Spec Preise §7.3): Kategorie laut Recorder; je Variante genau ein Untertyp, übrige (z. B. `Unlimited …`, `1st Edition`) ohne Preis.
    tcgcsv: { categoryId: 3, subTypes: { Normal: 'normal', Holofoil: 'holo', 'Reverse Holofoil': 'reverse', '1st Edition Holofoil': 'firstEdition' } } },
  // Koreanisch und Chinesisch (vereinfacht, traditionell) wie bei Cardmarket (Nachtrag Abgleich §1).
  languages: ['en', 'de', 'fr', 'it', 'es', 'pt', 'ja', 'ko', 'zh-Hans', 'zh-Hant'],
  variants: ['normal', 'holo', 'reverse', 'firstEdition'].map(id => ({ id, names: { de: ({ normal: 'Normal', holo: 'Holo', reverse: 'Reverse', firstEdition: 'Erstauflage' } as Record<string, string>)[id], en: id } })),
  priceKeys: { normal: [{ source: 'cardmarket', field: 'trend' }, usd], holo: [{ source: 'cardmarket', field: 'trend' }, usd], reverse: [{ source: 'cardmarket', field: 'trend-holo' }, usd], firstEdition: [{ source: 'cardmarket', field: 'trend' }, usd] },
  sealedPriceKeys: [{ source: 'cardmarket', field: 'trend' }, usd],
  priceReferences: [{ source: 'cardmarket', field: 'trend', base: 'avg30', confirm: 'avg7' }],
  sealedCategories: { source: 'cardmarket', map: {
    'Pokémon Blisters': 'blister', // Sealed blister packs.
    'Pokémon Booster': 'booster', // Individual sealed booster packs.
    'Pokémon Box Set': 'box_collection', // Sealed collections and boxed products.
    'Pokémon Display': 'display', // Sealed booster boxes.
    'Pokémon Elite Trainer Boxes': 'etb_bundle', // Sealed ETBs.
    'Pokémon Theme Decks': 'deck', // Sealed theme decks.
    'Pokémon Tins': 'tin', // Sealed tins.
    'Pokémon Trainer Kits': 'deck', // Sealed starter decks / trainer kits.
    // PCG Set: assembled card sets. Pokémon Coins: accessories. Pokémon Lot: mixed lots.
    // These three recorded categories are deliberately excluded.
  } },
  primarySource: 'tcgdex', excludeSets: { field: 'serie.id', values: ['tcgp'] },
});
