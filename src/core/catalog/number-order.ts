// Natürliche Sortierung der Kartennummern (Nachtrag Katalog-Ansicht): Präfix für sich, dann die erste Zahl numerisch,
// dann der Rest (Druckzusatz). Werte wie `ID…` und Promo-Präfixe bleiben Präfix; ohne Nummer ans Ende. Die Seite
// entscheidet bei Gleichstand über die ID.
const SEP = '\u0001';
export function numberOrder(number: string | null): string {
  if (number === null) return '￿';
  const match = /^(\D*)(\d+)(.*)$/s.exec(number.trim());
  if (!match) return `${number.trim().toUpperCase()}${SEP}${SEP}`;
  const digits = match[2].replace(/^0+(?=\d)/, '');
  return `${match[1].toUpperCase()}${SEP}${digits.padStart(12, '0')}${SEP}${match[3].toUpperCase()}`;
}
