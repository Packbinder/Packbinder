import { priceGuide, priceGuideCreatedAt, priceGuideVersion } from './price-guide';
import { productImages, tcgcsvImages } from './images';
import type { SourceModule } from '../../../src/core/modules/source-module';
import { sourceModuleSchema } from '../../../src/core/modules/source-module';
// USD über TCGCSV (Entscheid Oliver 24.10.2026, Spec Preise §7): parallel zu Cardmarket, aus per Vorgabe; im Paket nur Zuordnungs-IDs aus Katalogquellen (TCG-10).
export const tcgcsv: SourceModule = { ...sourceModuleSchema.parse({
  id: 'tcgcsv', name: 'TCGplayer', attribution: { de: 'Preisdaten: TCGplayer über TCGCSV', en: 'Price data: TCGplayer via TCGCSV' },
  notice: { de: 'Dieses Produkt verwendet TCGplayer-Daten, wird aber von TCGplayer weder unterstützt noch zertifiziert.', en: 'This product uses TCGplayer data but is not endorsed or certified by TCGplayer.' },
  url: 'https://tcgcsv.com/docs', license: 'Keine Lizenz, spiegelt TCGplayer; ADR 0001 mit Entscheid Oliver 24.10.2026',
  models: ['a'], packageFields: ['keys'], minIntervalMs: 100, hosts: ['tcgcsv.com'], currency: 'USD', defaultEnabled: false,
  // TCGCSV-Doku: mehr als 10.000 Abrufe am Tag führen zur Sperre.
  requestBudget: { perDay: 10000 },
  // TCGplayer ist der US-Markt mit englischen Karten (Entscheid Oliver 24.10.2026); mehrdeutige Schlüssel werden abgelehnt.
  marketLanguages: ['en'], exclusivePriceKeys: true,
  capabilities: { catalog: false, productList: false, prices: { fields: { marketPrice: { currency: 'USD' } } } },
}), priceGuide, priceGuideCreatedAt, priceGuideVersion, productImages, images: tcgcsvImages };
