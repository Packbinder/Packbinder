import type { PriceArchiveMapping } from '../../src/core/pricing/archive';
import { pkmnCmGuideArchive, pkmnPptUsdArchive } from './pkmn-studio/price-archive';
// Zuordnungen für den Archiv-Import (`pnpm import:price-archive`, Spec Umzug §3): je Spiel und Quelle höchstens eine.
export const priceArchives: readonly PriceArchiveMapping[] = [pkmnCmGuideArchive, pkmnPptUsdArchive];
