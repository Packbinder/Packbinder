import { sourceModuleSchema, type SourceModule } from '../../../src/core/modules/source-module';
// Fan API: community applications allowed, dataset redistribution prohibited; link to API documentation where possible (ADR 0001). The notice names source and rights holders and stays
// untranslated in both languages, like punk-records (Spec Digimon und Vanguard §2.1, Entscheid Orchestrator).
const NOTICE = 'Card data from digimoncard.io. Digimon Card Game ©Akiyoshi Hongo, Toei Animation; BANDAI. Packbinder is not affiliated with or endorsed by Bandai or digimoncard.io. API: https://digimoncard.io/api-documentation';
export const digimoncardio: SourceModule = sourceModuleSchema.parse({
  id: 'digimoncardio', attribution: { de: 'Kartendaten: digimoncard.io', en: 'Card data: digimoncard.io' },
  notice: { de: NOTICE, en: NOTICE }, url: 'https://digimoncard.io/api-documentation',
  license: 'Keine Lizenz, öffentliche Fan-API mit Abrufgrenze (15 Anfragen je 10 s); nur IDs weitergeben (ADR 0001)',
  models: ['a', 'ci', 'b'], packageFields: ['keys'], keys: 'one', minIntervalMs: 1000, hosts: ['digimoncard.io'],
  capabilities: { catalog: true, productList: false, prices: { fields: {} } },
});
