import { sourceModuleSchema, type SourceModule } from '../../../src/core/modules/source-module';
import { tcgdexImages } from './images';
export const tcgdex: SourceModule = { ...sourceModuleSchema.parse({
  id: 'tcgdex', attribution: { de: 'Kartendaten: TCGdex', en: 'Card data: TCGdex' }, url: 'https://tcgdex.dev', license: 'MIT',
  models: ['a', 'ci', 'b'], packageFields: ['code', 'nameEn', 'nameDe', 'releaseDate', 'number', 'rarity', 'variants', 'keys', 'imageRef'], keys: 'one', minIntervalMs: 100, hosts: ['api.tcgdex.net'],
  capabilities: { catalog: true, productList: false, prices: { fields: {} } },
}), images: tcgdexImages };
