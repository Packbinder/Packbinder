import type { Db } from './client';

// Statistik für den Abfrageplaner (`sqlite_stat1`, Ausfall 24.11.2026): Ohne sie wählte SQLite für `catalog_price_key` den Index über die
// Quelle und las je Posten alle Schlüssel der Quelle. `optimize` analysiert nur Tabellen ohne Statistik oder mit stark veränderter Zeilenzahl
// (Faktor 25), `0x10000` auch solche, die diese Verbindung noch nicht abgefragt hat; `analysis_limit` begrenzt die Zeilen je Index.
// Nur auf der schreibenden Verbindung nach Start bzw. Katalog-Lauf aufrufen, nie in einem Leseweg. Ein Fehler steht nur im Log.
const ANALYSIS_LIMIT = 1000;
export function optimizeDatabase(db: Db): void {
  const c = db.$client;
  try {
    c.pragma(`analysis_limit = ${ANALYSIS_LIMIT}`);
    c.pragma('optimize = 0x10002');
  } catch (error) {
    console.warn(`Packbinder: Statistik der Datenbank nicht aktualisiert (${(error as { code?: string }).code ?? 'unbekannter Fehler'})`);
  }
}
