import { sourceModuleSchema, type SourceModule } from '../../../src/core/modules/source-module';
import { lorcanaImages } from './images';
export const lorcanajson: SourceModule = { ...sourceModuleSchema.parse({
  id: 'lorcanajson', attribution: { de: 'Kartendaten: LorcanaJSON', en: 'Card data: LorcanaJSON' }, url: 'https://lorcanajson.org',
  license: 'Daten ohne eigene Lizenz, Ravensburger Community Code; nur IDs weitergeben (ADR 0001)',
  models: ['a', 'ci', 'b'], packageFields: ['keys'], keys: 'one', minIntervalMs: 500, hosts: ['lorcanajson.org'],
  capabilities: { catalog: true, productList: false, prices: { fields: {} } },
}), images: lorcanaImages };
