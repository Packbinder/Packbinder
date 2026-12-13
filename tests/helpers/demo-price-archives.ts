import type { PriceArchiveMapping } from '../../src/core/pricing/archive';
// Synthetische Archiv-Zuordnung für Tests und den Rauchtest außerhalb des Checkouts (PACKBINDER_TEST_MODULES=1):
// Quelle `guide` des Archivs → Feld `trend` der Testquelle, alles andere übersprungen.
export const demoPriceArchives: readonly PriceArchiveMapping[] = [{ gameId: 'demo-game', source: 'demo-source', mapper: () => row =>
  row.source !== 'guide' ? { skip: 'other-source' } : { externalId: row.itemId, field: 'trend' } }];
