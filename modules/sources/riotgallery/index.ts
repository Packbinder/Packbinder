import { sourceModuleSchema, type SourceModule } from '../../../src/core/modules/source-module';
// Riot's required wording, unchanged in both languages (riotgames.com/en/legal, Spec Riftbound §2.4).
const RIOT_NOTICE = 'Packbinder was created under Riot Games\' "Legal Jibber Jabber" policy using assets owned by Riot Games. Riot Games does not endorse or sponsor this project.';
export const riotgallery: SourceModule = sourceModuleSchema.parse({
  id: 'riotgallery', attribution: { de: 'Kartendaten: Riftbound-Kartengalerie (Riot Games)', en: 'Card data: Riftbound card gallery (Riot Games)' },
  notice: { de: RIOT_NOTICE, en: RIOT_NOTICE }, url: 'https://playriftbound.com/en-us/card-gallery/',
  license: 'Keine Lizenz, offizielle Kartengalerie von Riot Games; Riots Fan-Regeln mit Pflichthinweis; nur IDs weitergeben (ADR 0001)',
  models: ['a', 'ci', 'b'], packageFields: ['keys'], keys: 'one', minIntervalMs: 1000, hosts: ['content.publishing.riotgames.com'],
  capabilities: { catalog: true, productList: false, prices: { fields: {} } },
});
