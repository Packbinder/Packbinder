/**
 * Startbestand für Ideen (Plan Umzug Teil 3, I3, Spec Umzug §4): die Funktionen aus PKMN Studio, die Packbinder noch
 * nicht hat, und die Wünsche aus der MVP-Spec §11. Titel je Sprache höchstens 80, Text höchstens 500 Zeichen
 * (`IDEA_TITLE_MAX`/`IDEA_BODY_MAX`); jede Idee hat Titel und kurzen Text in beiden Sprachen. Sachlich, ohne
 * Marketing, Ton nach DESIGN.md. Der Bestand entsteht beim ersten Einschalten des Schalters (idempotent, Marker in
 * `instance_meta`, siehe `setIdeasEnabled` in `ideas.ts`); Admins können ihn später wie jede Idee ändern oder
 * zusammenlegen.
 */
export type SeedIdea = { titleDe: string; bodyDe: string; titleEn: string; bodyEn: string };

export const SEED_IDEAS: SeedIdea[] = [
  {
    titleDe: 'Scan per Foto',
    bodyDe: 'Karte fotografieren und einen Vorschlag zum Eintragen bekommen.',
    titleEn: 'Scan by photo',
    bodyEn: 'Photograph a card and get a suggestion for adding it to the collection.',
  },
  {
    titleDe: 'Barcode/EAN für Sealed',
    bodyDe: 'Sealed-Produkte über den Strichcode eintragen statt über die Suche.',
    titleEn: 'Barcode/EAN for sealed products',
    bodyEn: 'Add sealed products by scanning their barcode instead of searching.',
  },
  {
    titleDe: 'Öffnen mit Einstand',
    bodyDe: 'Beim Öffnen eines Produkts seinen Kaufpreis auf den Inhalt übertragen.',
    titleEn: 'Opening with cost basis',
    bodyEn: 'When opening a product, carry its purchase price over to the contents.',
  },
  {
    titleDe: 'Set-Fortschritt und Master-Set',
    bodyDe: 'Zeigen, wie viel von einem Set schon im Bestand ist.',
    titleEn: 'Set progress and master set',
    bodyEn: 'Show how much of a set is already in the collection.',
  },
  {
    titleDe: 'Konvolut-Bewertung',
    bodyDe: 'Eine Sammlung oder einen Posten als Ganzes bewerten.',
    titleEn: 'Bulk lot valuation',
    bodyEn: 'Value a whole collection or lot at once.',
  },
  {
    titleDe: 'Verkauf und Gewinn',
    bodyDe: 'Verkäufe festhalten und Differenz zum Einstand zeigen.',
    titleEn: 'Sales and profit',
    bodyEn: 'Record sales and show the difference from the purchase price.',
  },
  {
    titleDe: 'Bilder der Karten und Produkte',
    bodyDe: 'Eigene Fotos zu Karten und Produkten im Bestand ablegen.',
    titleEn: 'Card and product images',
    bodyEn: 'Attach your own photos to cards and products in the collection.',
  },
  {
    titleDe: 'Marktlage und Kaufchancen',
    bodyDe: 'Überblick über Preise und Verfügbarkeit im Handel.',
    titleEn: 'Market overview and buying opportunities',
    bodyEn: 'An overview of prices and availability on the market.',
  },
  {
    titleDe: 'Weitere Preisquellen',
    bodyDe: 'Preise aus weiteren Quellen neben den bestehenden abrufen.',
    titleEn: 'More price sources',
    bodyEn: 'Fetch prices from more sources alongside the existing ones.',
  },
  {
    titleDe: 'Volle Kataloge für One Piece und Riftbound (Set und Nummer)',
    bodyDe: 'Komplette Kartenlisten mit Set und Nummer für diese Spiele.',
    titleEn: 'Full catalogues for One Piece and Riftbound (set and number)',
    bodyEn: 'Complete card lists with set and number for these games.',
  },
  {
    titleDe: 'Schnittstelle und MCP-Server',
    bodyDe: 'Bestand aus anderen Programmen und KI-Assistenten heraus lesen.',
    titleEn: 'API and MCP server',
    bodyEn: 'Read the collection from other programs and AI assistants.',
  },
  {
    titleDe: 'Zusammenführen beim Wiederherstellen',
    bodyDe: 'Beim Wiederherstellen gleiche Posten erkennen und zusammenführen.',
    titleEn: 'Merge on restore',
    bodyEn: 'Recognise and merge matching items when restoring.',
  },
];
