import { setTimeout } from 'node:timers/promises';
import type { GameModule, LoaderContext } from '../../../../src/core/modules/game-module';
import { catalogRecordSchema } from '../../../../src/core/catalog/records';
import fixture from './records.json';
// Import aus anderen Apps (Spec Fremd-Import §2): erfundene Collectr-Kategorie und Drucke; Dragon Shield ordnet hier über Set und Nummer zu (E2E).
const demoPrint = (raw: string) => ({ Normal: 'plain', 'Reverse Holofoil': 'reverse' } as Record<string, string>)[raw];
export const fullModule: GameModule = {
  imports: { collectr: { categories: ['Demo'], variant: demoPrint }, dragonshield: { matchSetNumber: true, variant: demoPrint } },
  manifest: { id: 'demo-game', kind: 'full', names: { de: 'Demo', en: 'Demo' }, languages: ['en', 'de'], variants: [{ id: 'plain', names: { de: 'Normal', en: 'Plain' } }, { id: 'reverse', names: { de: 'Reverse Holo', en: 'Reverse Holo' } }],
    // TCGCSV (USD, aus per Vorgabe) für Währungs-Tests und E2E; synthetische Kategorie, nie abgerufen (Plan Preise T4.7a).
    sources: { 'demo-source': {}, 'demo-alt': {}, cardmarket: { idGame: 999, urlGame: 'Demo', urlCategories: { 'Box-Sets': 'box_collection', Boosters: 'booster' } }, tcgcsv: { categoryId: 71, subTypes: { Normal: 'plain', 'Reverse Holofoil': 'reverse' } } }, primarySource: 'demo-source',
    priceKeys: { plain: [{ source: 'cardmarket', field: 'trend' }, { source: 'demo-source', field: 'trend' }, { source: 'demo-source', field: 'avg30' }, { source: 'tcgcsv', field: 'marketPrice' }], reverse: [{ source: 'cardmarket', field: 'trend-holo' }, { source: 'tcgcsv', field: 'marketPrice' }] },
    sealedPriceKeys: [{source:'cardmarket',field:'trend'},{source:'demo-source',field:'trend'}], priceReferences: [{ source: 'cardmarket', field: 'trend', base: 'avg30', confirm: 'avg7' }], sealedCategories: { source: 'cardmarket', map: { Box: 'box_collection', Booster: 'booster' } } },
  async *load(ctx) {
    const count = Math.max(1, Number(process.env.PACKBINDER_TEST_CATALOG_COUNT ?? 1));
    const delay = Number(process.env.PACKBINDER_TEST_CATALOG_DELAY_MS ?? 0);
    const set = catalogRecordSchema.parse(fixture[0]);
    yield set;
    if (process.env.PACKBINDER_TEST_SLOW_REPEAT === '1' && set.type === 'set' && (await ctx.known.setState(set.keys[0]))?.status === 'complete') await setTimeout(30_000, undefined, { signal: ctx.signal });
    const template = catalogRecordSchema.parse(fixture[1]);
    if (template.type !== 'card') throw new Error('Fixture needs card');
    for (let n = 0; n < count; n++) {
      ctx.signal.throwIfAborted(); if (delay) await setTimeout(delay, undefined, { signal: ctx.signal });
      yield count === 1 ? template : { ...template, number: String(n), sourceKeys: [{ source: template.sourceKeys[0].source, externalId: `card-${n}` }], priceKeys: [] };
    }
    yield catalogRecordSchema.parse(fixture[2]);
  },
};
export function fixtureContext(): LoaderContext { return { fetchJson: async () => null, known: { setState: async () => null, setsToRefresh: async () => [] }, signal: new AbortController().signal, log() {} }; }
