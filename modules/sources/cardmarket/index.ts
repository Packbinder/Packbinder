import { cachedProductList, parseProductUrl, slugify } from './url';
import { productLink } from './link';
import { priceGuide, priceGuideCreatedAt } from './price-guide';
import type { SourceModule } from '../../../src/core/modules/source-module';
import { sourceModuleSchema } from '../../../src/core/modules/source-module';
export const cardmarket: SourceModule = { ...sourceModuleSchema.parse({
  id: 'cardmarket', name: 'Cardmarket', attribution: { de: 'Preisdaten: Cardmarket', en: 'Price data: Cardmarket' },
  url: 'https://www.cardmarket.com/en/Policies/GeneralTermsAndConditions', license: 'Öffentlicher Export; ADR 0001',
  models: ['a', 'ci', 'b'], packageFields: ['nameEn', 'keys'], keys: 'many',
  minIntervalMs: 1000, hosts: ['downloads.s3.cardmarket.com'], currency: 'EUR',
  capabilities: { catalog: false, productList: true, prices: { fields: Object.fromEntries(['trend', 'trend-holo', 'trend-foil', 'avg7', 'avg7-foil', 'avg30', 'avg30-foil'].map(f => [f, { currency: 'EUR' }])) } },
}), priceGuide, priceGuideCreatedAt, productLink, cachedProductList, parseProductUrl, slugify };
