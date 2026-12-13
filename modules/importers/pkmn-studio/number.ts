// Nummernübersetzung des Importers (Nachtrag Abgleich §1): PKMN Studio (pokemontcg.io) und Packbinder (TCGdex) schreiben dieselbe
// Kartennummer verschieden (`25` und `025`, `TG01`, `025/198`). Verglichen wird ein Schlüssel: nur der Teil vor `/`, Großbuchstaben,
// führende Nullen der ersten Ziffernfolge weg; Präfixe (`TG`, `GG`, `SV`, `RC` …) und Druckzusätze (`177a`) bleiben.
export function cardNumberKey(value: string): string | null {
  const head = value.split('/')[0].trim().toUpperCase();
  if (!head) return null;
  return head.replace(/^([^0-9]*)0+(?=\d)/, '$1');
}
/**
 * Passt ein Katalogtreffer über die Cardmarket-ID zur PKMN-Karte (TCG-17)? PKMN Studio trägt teils die Cardmarket-ID einer anderen Karte;
 * ein Treffer gilt nur, wenn beide Nummern denselben Schlüssel haben. Ohne PKMN-Nummer wird nicht geprüft, ohne Katalognummer passt nichts.
 * Nie über den Namen.
 */
export function numbersAgree(print: { set: string; number: string } | undefined, catalogNumber: string | null | undefined): boolean {
  const key = print === undefined ? null : cardNumberKey(print.number);
  if (key === null) return true;
  if (!catalogNumber) return false;
  return (classicCollection(print!) && /^CC/i.test(catalogNumber.trim())) || cardNumberKey(catalogNumber) === key;
}
/**
 * Celebrations Classic Collection in PKMN Studio (Entscheid Orchestrator, TCG-17): Set `cel25c` oder `cel25` mit einer Nummer wie `15A1`
 * oder `113A`. pokemontcg.io schreibt dort die Nummer der Originalkarte, der Katalog `CC001` bis `CC025`; ein Treffer auf eine `CC`-Nummer
 * gilt deshalb nur für diese Karten. Hauptset-Karten aus `cel25` vergleichen normal.
 */
function classicCollection(print: { set: string; number: string }): boolean {
  return print.set === 'cel25c' || (print.set === 'cel25' && /^\d+A\d*$/i.test(print.number.trim()));
}
