import type { CatalogRecord } from '../../src/core/catalog/records';
import type { GameModule, LoaderContext } from '../../src/core/modules/game-module';
export function moduleContext(data: Record<string, unknown>) {
  const calls: string[] = []; const logs: string[] = [];
  const ctx: LoaderContext = { signal: new AbortController().signal, log: message => logs.push(message), known: { setState: async () => null, setsToRefresh: async () => [] },
    async fetchJson(_source, url) { calls.push(url); if (!(url in data)) throw Error(`Unexpected fetch: ${url}`); return structuredClone(data[url]); } };
  return { ctx, calls, logs };
}
export async function collect(module: GameModule, ctx: LoaderContext) { const rows: CatalogRecord[] = []; for await (const row of module.load(ctx)) rows.push(row); return rows; }
