import { sourceModuleSchema, type SourceModule } from '../../../src/core/modules/source-module';
export const netdeck: SourceModule = sourceModuleSchema.parse({
  id: 'netdeck', attribution: { de: 'Kartendaten: netdeck.gg', en: 'Card data: netdeck.gg' }, url: 'https://netdeck.gg',
  license: 'Keine Lizenz, offizielle Datenbank über netdeck.gg; nur IDs weitergeben (ADR 0001)',
  models: ['a', 'ci', 'b'], packageFields: ['keys'], keys: 'one', minIntervalMs: 1000, hosts: ['api.netdeck.gg'],
  capabilities: { catalog: true, productList: false, prices: { fields: {} } },
});
