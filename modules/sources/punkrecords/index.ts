import { sourceModuleSchema, type SourceModule } from '../../../src/core/modules/source-module';
// Bandai has no fan policy with prescribed wording; this notice stays untranslated in both languages (Spec One Piece §2.1, Entscheid Orchestrator).
const BANDAI_NOTICE = 'Card data from the official ONE PIECE CARD GAME card list via punk-records. ©Eiichiro Oda/Shueisha, Toei Animation; BANDAI. Packbinder is not affiliated with or endorsed by Bandai.';
export const punkrecords: SourceModule = sourceModuleSchema.parse({
  id: 'punkrecords', attribution: { de: 'Kartendaten: offizielle One-Piece-Kartenliste über punk-records', en: 'Card data: official One Piece card list via punk-records' },
  notice: { de: BANDAI_NOTICE, en: BANDAI_NOTICE }, url: 'https://github.com/buhbbl/punk-records',
  license: 'Keine Lizenz für die Daten (Pipeline AGPL), Abschrift der offiziellen Bandai-Kartenliste mit Vorbehalt; nur IDs weitergeben (ADR 0001)',
  models: ['a', 'ci', 'b'], packageFields: ['keys'], keys: 'one', minIntervalMs: 1000, hosts: ['raw.githubusercontent.com'],
  capabilities: { catalog: true, productList: false, prices: { fields: {} } },
});
