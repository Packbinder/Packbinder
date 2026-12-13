import { sourceModuleSchema, type SourceModule } from '../../../src/core/modules/source-module';
import { scryfallImages } from './images';
export const mtgjson: SourceModule = { ...sourceModuleSchema.parse({
  id: 'mtgjson', attribution: { de: 'Kartendaten: MTGJSON', en: 'Card data: MTGJSON' }, url: 'https://mtgjson.com/license/', license: 'MIT',
  models: ['a', 'ci', 'b'], packageFields: ['code', 'nameEn', 'nameDe', 'releaseDate', 'number', 'rarity', 'variants', 'keys', 'imageRef'], keys: 'one',
  minIntervalMs: 250, hosts: ['mtgjson.com'], capabilities: { catalog: true, productList: false, prices: { fields: {} } },
}), images: scryfallImages };
