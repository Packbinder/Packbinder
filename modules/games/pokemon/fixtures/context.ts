import type { LoaderContext, SetState } from '../../../../src/core/modules/game-module';
import responses from './responses.json';
const data = responses as Record<string, unknown>;
export function pokemonContext(opts: { state?: SetState; refresh?: boolean; failCard?: number; stem?: boolean; rarity?: string; image?: (card: Record<string, unknown>) => unknown } = {}): { ctx: LoaderContext; calls: string[] } {
  let cardCalls = 0; const calls: string[] = [];
  return { calls, ctx: {
    signal: new AbortController().signal, log() {}, known: { setState: async () => opts.state ?? null, setsToRefresh: async () => opts.refresh ? [{ source: 'tcgdex', externalId: 'base1' }] : [] },
    async fetchJson(_source, url) {
      calls.push(url);
      if (url.includes('/cards/')) { cardCalls++; if (opts.failCard === cardCalls) throw new Error('tcgdex failure'); }
      if (!(url in data)) throw new Error(`Unexpected fetch: ${url}`);
      const value = structuredClone(data[url]);
      if (url.includes('/cards/') && value && typeof value === 'object') {
        const card = value as Record<string, unknown>; if (opts.rarity) card.rarity = opts.rarity;
        if (opts.image) card.image = opts.image(card);
        // Explicitly synthetic stem-form case; live responses are retained verbatim after whitelisting.
        if (opts.stem) { card.thirdParty = { cardmarket: 273696 }; delete card.variants_detailed; }
      }
      return value;
    },
  } };
}
export function fixtureContext(): LoaderContext { return pokemonContext().ctx; }
