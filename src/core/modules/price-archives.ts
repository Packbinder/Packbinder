import { priceArchives } from '../../../modules/importers';
import { demoPriceArchives } from '../../../tests/helpers/demo-price-archives';
import type { PriceArchiveMapping } from '../pricing/archive';
/** Registrierte Archiv-Zuordnungen (`modules/importers/index.ts`), in Tests zusätzlich die synthetische. */
export function priceArchiveMappings(): readonly PriceArchiveMapping[] {
  return process.env.VITEST || process.env.PACKBINDER_TEST_MODULES === '1' ? [...priceArchives, ...demoPriceArchives] : priceArchives;
}
