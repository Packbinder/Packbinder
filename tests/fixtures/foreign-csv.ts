// Testdateien für den Import aus anderen Apps (Spec Fremd-Import §4, Abnahme 1). Erfunden: nur die Kopfzeilen und Wertebereiche stammen
// aus dem Formatnachweis `docs/proofs/2026-11-23-fremd-import-formate.md`, jeder Name, jede Nummer, jeder Preis ist synthetisch.

/** Eine Zeile in der Reihenfolge der Kopfzeile; Felder mit Komma, Anführungszeichen oder Zeilenumbruch in Anführungszeichen. */
export function csvLine(header: readonly string[], values: Record<string, string>, delimiter = ','): string {
  return header.map(column => {
    const value = values[column] ?? '';
    return /[",;\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
  }).join(delimiter);
}
export const csvFile = (header: readonly string[], rows: Record<string, string>[], preamble = '', eol = '\n') =>
  [...(preamble ? [preamble] : []), header.join(','), ...rows.map(row => csvLine(header, row))].join(eol) + eol;

// ManaBox, Formatnachweis §1: vier Kopfformen. A (20) und B (18) aus dem Parser von arcane-exchange (Fremdcode) und dem App-Store-Verlauf,
// C (17) und D (15) aus echten Exporten in StepKie/MtgCsvHelper (`manabox-collection.csv`, `manabox-real-export.csv`).
const MANABOX_D = ['Name', 'Set code', 'Set name', 'Collector number', 'Foil', 'Rarity', 'Quantity', 'ManaBox ID', 'Scryfall ID', 'Purchase price', 'Misprint', 'Altered', 'Condition', 'Language', 'Purchase price currency'];
const MANABOX_B = ['Name', 'Set code', 'Set name', 'Collector number', 'Foil', 'Rarity', 'Quantity', 'ManaBox ID', 'Scryfall ID', 'Purchase price', 'Misprint', 'Altered', 'Signed', 'Condition', 'Language', 'Proxy', 'Purchase price currency', 'Added'];
export const MANABOX_HEADERS = {
  20: ['Binder Name', 'Binder Type', ...MANABOX_B], 18: MANABOX_B, 17: ['Binder Name', 'Binder Type', ...MANABOX_D], 15: MANABOX_D,
} as const;

// Dragon Shield, Formatnachweis §2: Präambel `"sep=,"`, gleicher Kopf für Magic, Pokémon und Yu-Gi-Oh!; die drei Preisspalten am Ende
// hängen vom Marktplatz ab (`LOW,MID,MARKET` bei TCGplayer, `AVG,LOW,TREND` bei Cardmarket). Echter Magic-Export in MtgCsvHelper
// (`dragonshield-real-export.csv`), Vorlagen des Herstellers unter files.dragonshield.com/{poketcg,yugioh}/import/DragonShieldFolder.csv.
const DRAGONSHIELD_BASE = ['Folder Name', 'Quantity', 'Trade Quantity', 'Card Name', 'Set Code', 'Set Name', 'Card Number', 'Condition', 'Printing', 'Language', 'Price Bought', 'Date Bought'];
export const DRAGONSHIELD_HEADERS = { tcgplayer: [...DRAGONSHIELD_BASE, 'LOW', 'MID', 'MARKET'], cardmarket: [...DRAGONSHIELD_BASE, 'AVG', 'LOW', 'TREND'] } as const;
export const DRAGONSHIELD_PREAMBLE = '"sep=,"';

// Collectr, Formatnachweis §3: 16 Spalten aus einer echten Exportdatei (ojandali93/truepoint-server, `fixtures/export (1).csv`); das
// Exportdatum steht im Namen der Marktpreis-Spalte.
export const COLLECTR_HEADER = ['Portfolio Name', 'Category', 'Set', 'Product Name', 'Card Number', 'Rarity', 'Variance', 'Grade', 'Card Condition', 'Average Cost Paid', 'Quantity',
  'Market Price (As of 2026-08-26)', 'Price Override', 'Watchlist', 'Date Added', 'Notes'] as const;
