import type { CatalogRecord } from '../../../../src/core/catalog/records';

// E2E-Katalog für demo-game (Plan M5, A4/B3), nur mit E2E_SEED=1: ein synthetisches Sealed-Objekt mit Cardmarket-Schlüssel
// und eine synthetische Produktliste im Quellen-Cache. Damit findet das URL-Lernen einen Katalog-Eintrag (Box), ein
// eindeutiges Produkt außerhalb des Katalogs (Tin) und für jeden anderen Namen nichts. Keine echten Produkte oder Preise.
// Bilder (Spec Bilder): jede Karte trägt einen Bildverweis der Testquelle, ausgeliefert nur vom lokalen Bild-Testserver.
// Für die Katalog-Ansicht (Nachtrag 2026-10-23): ein Set mit 60 synthetischen Karten in zwei Varianten (Blättern, „nur fehlende“,
// Preise je Variante, dazu ein synthetischer TCGCSV-Schlüssel je Karte für USD; Seltenheit: 55 „Rare“ und 5 „Common“) und synthetische Produkte und Karten für One Piece, das der Test
// selbst ein- und wieder ausschaltet. Magic ergänzt Display und Karten für die Öffnen-Probe (TCG-30).
export const E2E_LONG_PRODUCT = 'Überraschungsbeutel-Sonderedition Prismatische Entwicklungsbox';
const sampleSet = { source: 'demo-source', externalId: 'e2e-sample' };
const sampleCards: CatalogRecord[] = [
  { type: 'set', code: 'sample', nameEn: 'Sample Set', nameDe: 'Probeset', releaseDate: '2024-05-01', keys: [sampleSet], origin: { nameEn: 'demo-source', nameDe: 'demo-source', code: 'demo-source', releaseDate: 'demo-source', keys: 'demo-source' } },
  ...Array.from({ length: 60 }, (_, i): CatalogRecord => ({ type: 'card', setKey: sampleSet, number: String(i + 1), nameEn: `Sample Card ${i + 1}`, nameDe: `Probekarte ${i + 1}`, rarity: i % 12 ? 'Rare' : 'Common', variants: ['plain', 'reverse'],
    sourceKeys: [{ source: 'demo-source', externalId: `e2e-sample-${i + 1}` }], imageRef: `e2e-sample-${i + 1}`,
    priceKeys: [{ variant: 'plain', source: 'cardmarket', externalId: `9${i + 1001}`, field: 'trend' }, { variant: 'reverse', source: 'cardmarket', externalId: `9${i + 1001}`, field: 'trend-holo' },
      { variant: 'plain', source: 'tcgcsv', externalId: `${i + 5001}:Normal`, field: 'marketPrice' }],
    origin: { nameEn: 'demo-source', nameDe: 'demo-source', number: 'demo-source', rarity: 'demo-source', variants: 'demo-source', setKey: 'packbinder', priceKeys: 'packbinder', keys: 'demo-source', imageRef: 'demo-source' } })),
  { type: 'set-complete', setKey: sampleSet },
];
const onePiece = (n: number, name: string, category: string, releaseDate?: string): CatalogRecord => ({ type: 'sealed', nameEn: name, category: { source: 'cardmarket', value: category },
  keys: [{ source: 'cardmarket', externalId: `98000${n}` }], priceKeys: [], languages: ['en'], ...(releaseDate ? { releaseDate } : {}),
  origin: { nameEn: 'cardmarket', keys: 'cardmarket', category: 'packbinder', ...(releaseDate ? { releaseDate: 'cardmarket' } : {}) } });
// One Piece (Spec One Piece mit Einzelkarten): ein Set nach Regel 2 (Pack-Titel) mit drei Karten wie aus dem Loader, synthetische Namen und IDs.
const opSet = { source: 'cardmarket', externalId: '990001' };
const opCard = (id: string, number: string, name: string, rarity?: string): CatalogRecord => ({ type: 'card', setKey: opSet, number, nameEn: name, ...(rarity ? { rarity } : {}), variants: ['normal'],
  sourceKeys: [{ source: 'cardmarket', externalId: id }], priceKeys: [],
  origin: { keys: 'cardmarket', setKey: 'packbinder', number: 'cardmarket', nameEn: 'cardmarket', ...(rarity ? { rarity: 'punkrecords' } : {}), variants: 'packbinder', priceKeys: 'packbinder' } });
const onePieceCards: CatalogRecord[] = [
  { type: 'set', keys: [opSet], code: 'CM990001', nameEn: 'Sample Pack [OP-01]', origin: { keys: 'cardmarket', code: 'packbinder', nameEn: 'punkrecords' } },
  opCard('990010', 'OP01-001', 'Sample Leader', 'L'), opCard('990016', 'OP01-016·990016', 'Sample Character', '? R / SP'), opCard('990099', 'CM990099', 'Sample DON!!'),
  { type: 'set-complete', setKey: opSet },
];
// Digimon (Spec Digimon und Vanguard): ein Set mit Tabellenname und Sealed, ein Set nach Regel 2 (digimoncard.io), Karten wie aus dem
// Loader; Vanguard nur Sealed. Synthetische Namen und IDs.
const dgTable = { source: 'cardmarket', externalId: '991001' }; const dgApi = { source: 'cardmarket', externalId: '991002' };
const dgCard = (setKey: typeof dgTable, id: string, number: string, name: string, rarity?: string): CatalogRecord => ({ type: 'card', setKey, number, nameEn: name, ...(rarity ? { rarity } : {}), variants: ['normal'],
  sourceKeys: [{ source: 'cardmarket', externalId: id }], priceKeys: [],
  origin: { keys: 'cardmarket', setKey: 'packbinder', number: 'cardmarket', nameEn: 'cardmarket', ...(rarity ? { rarity: 'digimoncardio' } : {}), variants: 'packbinder', priceKeys: 'packbinder' } });
const digimonCards: CatalogRecord[] = [
  { type: 'set', keys: [dgTable], code: 'CM991001', nameEn: 'Sample Legend', origin: { keys: 'cardmarket', code: 'packbinder', nameEn: 'cardmarket' } },
  dgCard(dgTable, '991010', 'BT9-010', 'Sample Rookie', 'C'), dgCard(dgTable, '991011', 'BT9-081·991011', 'Sample Mega', 'SR'), dgCard(dgTable, '991012', 'BT9-099', 'Sample Mystery', '?'),
  { type: 'set-complete', setKey: dgTable },
  { type: 'set', keys: [dgApi], code: 'CM991002', nameEn: 'BT-99: Sample Booster', origin: { keys: 'cardmarket', code: 'packbinder', nameEn: 'digimoncardio' } },
  dgCard(dgApi, '991020', 'P-099', 'Sample Promo', 'P'), dgCard(dgApi, '991021', 'CM991021', 'Sample Token'),
  { type: 'set-complete', setKey: dgApi },
];
const sealedOf = (id: string, name: string, category: string, setKey?: typeof dgTable): CatalogRecord => ({ type: 'sealed', nameEn: name, category: { source: 'cardmarket', value: category },
  keys: [{ source: 'cardmarket', externalId: id }], priceKeys: [], languages: ['en'], ...(setKey ? { setKey } : {}),
  origin: { nameEn: 'cardmarket', keys: 'cardmarket', category: 'packbinder', ...(setKey ? { setKey: 'packbinder' } : {}) } });
// Spiele, deren E2E-Katalog ausgeschaltet angelegt wird (der Katalog-Test schaltet sie selbst ein und wieder aus).
export const e2eToggleGames = ['one-piece', 'digimon', 'vanguard', 'magic'];
export const e2eCatalog: Record<string, { sealed: CatalogRecord[]; cards?: CatalogRecord[]; productLists: Record<string, unknown> }> = {
  'demo-game': {
    sealed: [{ type: 'sealed', nameEn: 'Synthetic Demo Box', category: { source: 'cardmarket', value: 'Box' }, keys: [{ source: 'cardmarket', externalId: '900001' }],
      // Preis-Schlüssel für den Öffnen-Ablauf (Spec Öffnen §2): der Einstand verteilt auf den Inhalt; die Regel
      // `sealedPriceKeys` des Moduls kennt cardmarket trend, der Seed schreibt die Preispunkte (e2e-prices).
      priceKeys: [{ source: 'cardmarket', externalId: '900001', field: 'trend' }], languages: ['en', 'de'], origin: { nameEn: 'cardmarket', keys: 'cardmarket', category: 'packbinder' } },
    // Langer Name für die Bildschirm-Probe (`e2e/screens.spec.ts`): Kachel, Tabelle und Wunschliste müssen ihn umbrechen.
    // Dazu Filter nach Art und Set (Spec Katalog-Filter): eigene Art und ein Set, die Demo-Box bleibt ohne Set.
    { type: 'sealed', setKey: sampleSet, nameEn: E2E_LONG_PRODUCT, category: { source: 'cardmarket', value: 'Booster' }, keys: [{ source: 'cardmarket', externalId: '900003' }],
      priceKeys: [], languages: ['en'], origin: { nameEn: 'cardmarket', keys: 'cardmarket', category: 'packbinder', setKey: 'packbinder' } }],
    productLists: { cardmarket: { version: 1, createdAt: '2026-10-22T00:00:00+0000', products: [
      { idProduct: 900001, name: 'Synthetic Demo Box', categoryName: 'Box' },
      { idProduct: 900002, name: 'Synthetic Demo Tin', categoryName: 'Box' },
    ] } },
    cards: sampleCards,
  },
  magic: {
    sealed: [sealedOf('997001', 'Synthetic Magic Display', 'Magic Display')],
    cards: [
      { type: 'set', keys: [{ source: 'mtgjson', externalId: 'synthetic-magic' }], code: 'SYN', nameEn: 'Synthetic Magic Set', origin: { keys: 'mtgjson', code: 'mtgjson', nameEn: 'mtgjson' } },
      { type: 'card', setKey: { source: 'mtgjson', externalId: 'synthetic-magic' }, number: '1', nameEn: 'Synthetic Magic Card',
        variants: ['nonfoil', 'foil', 'etched'], sourceKeys: [{ source: 'mtgjson', externalId: 'synthetic-magic-card' }], priceKeys: [],
        origin: { keys: 'mtgjson', setKey: 'packbinder', number: 'mtgjson', nameEn: 'mtgjson', variants: 'mtgjson' } },
      { type: 'set-complete', setKey: { source: 'mtgjson', externalId: 'synthetic-magic' } },
    ],
    productLists: {},
  },
  'one-piece': {
    sealed: [onePiece(1, 'Sample Booster Box', 'One Piece Booster Boxes', '2025-02-01'), onePiece(2, 'Sample Starter Deck', 'One Piece Preconstructed Decks'), onePiece(3, 'Sample Booster', 'One Piece Booster', '2025-03-01')],
    productLists: {},
    cards: onePieceCards,
  },
  digimon: {
    sealed: [sealedOf('991101', 'Sample Legend Booster Box', 'Digimon Booster Boxes', dgTable), sealedOf('991102', 'Sample Starter Deck: Red', 'Digimon Starter Decks')],
    productLists: {},
    cards: digimonCards,
  },
  vanguard: {
    sealed: [sealedOf('992101', 'Sample Vanguard Booster', 'Cardfight!! Vanguard Booster'), sealedOf('992102', 'Sample Vanguard Booster Box', 'Cardfight!! Vanguard Booster Box'),
      sealedOf('992103', 'Sample Vanguard Trial Deck', 'Cardfight!! Vanguard Trial Deck')],
    productLists: {},
  },
};
