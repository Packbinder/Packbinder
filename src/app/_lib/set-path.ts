// Set-Adressen im Katalog (Nachtrag Katalog-Ansicht): Der Zusatz nach der Set-ID ist bedeutungslos. Dekodiert er zu einem
// Prozentzeichen oder gar nicht, scheitert Next.js nach der Umschreibung durch next-intl (500); dann fällt der Zusatz weg und
// die Seite leitet auf die kanonische Form um.
const SET_PATH = /^(\/(?:de|en)\/(?:katalog|catalog)\/[^/]+\/set\/[^/-]+)-[^/]*$/;

export function setPathWithoutBadSuffix(pathname: string): string | null {
  const match = SET_PATH.exec(pathname);
  if (!match) return null;
  try { if (!decodeURI(pathname).includes('%')) return null; } catch { /* nicht dekodierbar: Zusatz verwerfen */ }
  return `${match[1]}-`;
}
