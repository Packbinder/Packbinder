import { readFile } from 'node:fs/promises';
import { modules } from '../../../modules/games';
import { expect, test, vi, afterEach } from 'vitest';
import { z } from 'zod';
import { useTmpDir } from '../../../tests/helpers/tmp';
import { moduleFixture } from '../../../tests/helpers/catalog';
import * as games from '../modules/games';
import type { GameModule } from '../modules/game-module';
import { probeCatalog } from './package-probe';
const tmp = useTmpDir(); afterEach(() => vi.restoreAllMocks());
const root = 'https://example.test';
function module(id: string, samples = true): GameModule {
  return { ...moduleFixture, manifest: { ...moduleFixture.manifest, id }, probeList: { url: `${root}/${id}/list`, schema: z.object({ sets: z.array(z.string()) }) },
    ...(samples ? { async probeSamples(list: unknown, ctx: Parameters<NonNullable<GameModule['probeSamples']>>[1]) {
      for (const id of (list as { sets: string[] }).sets.slice(0, ctx.sampleSize)) await ctx.check({ url: `${root}/${id}`, schema: z.object({ name: z.string(), number: z.number() }) });
    } } : {}),
  };
}
test('probe aggregates all schema paths and fetch errors across games, defaults to three samples, never loads records', async () => {
  const a = module('a'); const b = module('b'); const listOnly = module('list-only', false);
  const load = vi.fn(); a.load = load; b.load = load; listOnly.load = load;
  vi.spyOn(games, 'gameModules').mockReturnValue([a, b, listOnly]); const urls: string[] = [];
  const result = await probeCatalog({ games: ['a', 'b', 'list-only'], cacheDir: tmp(), signal: new AbortController().signal, sleep: async () => {}, fetchImpl: async input => {
    const url = String(input); urls.push(url);
    if (url.endsWith('/list')) return Response.json({ sets: ['one','two','three','four'] });
    if (url.endsWith('/two')) return new Response('', { status: 404 });
    return Response.json({ name: 42, number: 'bad' });
  } });
  expect(result.valid).toBe(false);
  expect(result.errors).toHaveLength(10);
  expect(result.errors).toContainEqual({ game: 'a', source: 'demo-source', url: `${root}/one`, kind: 'schema', path: ['name'] });
  expect(result.errors).toContainEqual({ game: 'b', source: 'demo-source', url: `${root}/two`, kind: 'http', path: [] });
  expect(urls.filter(u => u.endsWith('/four'))).toEqual([]); expect(load).not.toHaveBeenCalled();
  expect(result.games).toEqual(['a', 'b', 'list-only']);
});
test('embedded record samples use the same fetched file, their exact schema paths, and module sample size', async () => {
  const m: GameModule = { ...module('embedded', false), probeSampleSize: 1, probeList: { url: `${root}/embedded`, schema: z.object({ cards: z.array(z.unknown()) }) }, async probeSamples(_list, ctx) {
    for (let i = 0; i < ctx.sampleSize; i++) await ctx.check({ url: `${root}/embedded`, path: ['cards', i], schema: z.object({ name: z.string() }) });
  } };
  vi.spyOn(games, 'gameModules').mockReturnValue([m]); const fetchImpl = vi.fn(async () => Response.json({ cards: [{ name: 4 }, { name: 5 }] }));
  const result = await probeCatalog({ games: ['embedded'], cacheDir: tmp(), signal: new AbortController().signal, fetchImpl });
  expect(fetchImpl).toHaveBeenCalledTimes(1);
  expect(result.errors).toEqual([{ game: 'embedded', source: 'demo-source', url: `${root}/embedded`, kind: 'schema', path: ['cards', 0, 'name'] }]);
});
test('probe uses normal retries and reports an unknown game without dropping other games', async () => {
  vi.spyOn(games, 'gameModules').mockReturnValue([module('list-only', false)]); let calls = 0;
  const result = await probeCatalog({ games: ['missing', 'list-only'], cacheDir: tmp(), signal: new AbortController().signal, sleep: async () => {}, fetchImpl: async () => ++calls === 1 ? new Response('', { status: 503 }) : Response.json({ sets: [] }) });
  expect(calls).toBe(2); expect(result.errors).toHaveLength(1); expect(result.errors[0]).toMatchObject({ game: 'missing', kind: 'unknown-game' });
});

async function recordingsFor(game: string): Promise<Record<string, unknown>> {
  // Riftbound and One Piece keep their card sources and singles beside the sealed recording (cards.json).
  const cards = await readFile(`modules/games/${game}/fixtures/cards.json`, 'utf8').then(JSON.parse, () => ({}));
  return { ...JSON.parse(await readFile(`modules/games/${game}/fixtures/responses.json`, 'utf8')), ...cards };
}
function recordedProbe(game: GameModule, recordings: Record<string, unknown>, urls: string[] = []) {
  vi.spyOn(games, 'gameModules').mockReturnValue([{ ...game, probeSampleSize: 1 }]);
  return probeCatalog({ games: [game.manifest.id], cacheDir: tmp(), signal: new AbortController().signal, sleep: async () => {}, fetchImpl: async input => {
    const url = String(input); urls.push(url);
    if (!(url in recordings)) throw new Error(`Missing recording ${url}`);
    return Response.json(recordings[url]);
  } });
}
test.each(modules)('$manifest.id probes every loader-aborting list, independently and together', async game => {
  const recordings = await recordingsFor(game.manifest.id);
  const lists = Object.keys(recordings).filter(url => /\/sets$|SetList\.json$|allCards\.json$|\/products_(non)?singles_|riftbound_gallery_cards\?.*&from=0&|punk-records\/main\/english\/|digimoncard\.io\/api-public\//.test(url));
  const urls: string[] = [];
  expect(await recordedProbe(game, recordings, urls)).toMatchObject({ valid: true, errors: [] });
  expect(urls).toEqual(expect.arrayContaining(lists));
  for (const url of lists) {
    const result = await recordedProbe(game, { ...recordings, [url]: null });
    expect(result.errors).toContainEqual(expect.objectContaining({ game: game.manifest.id, url, kind: 'schema' }));
  }
  const result = await recordedProbe(game, { ...recordings, ...Object.fromEntries(lists.map(url => [url, null])) });
  expect(new Set(result.errors.map(e => e.url))).toEqual(new Set(lists));
});
test.each(modules)('$manifest.id validates every record in already fetched catalogs', async game => {
  const recordings = await recordingsFor(game.manifest.id);
  for (const [url, raw] of Object.entries(recordings)) {
    if (!/allCards\.json$|\/products_(non)?singles_/.test(url)) continue;
    const data = raw as { cards?: unknown[]; products?: unknown[]; sets?: Record<string, unknown> };
    const records = data.cards ?? data.products; if (!records) continue;
    const index = records.length; records.push(...Array(4).fill(records[0]), null);
    const result = await recordedProbe(game, recordings);
    expect(result.errors).toContainEqual(expect.objectContaining({ url, kind: 'schema', path: [data.cards ? 'cards' : 'products', index + 4] }));
    records.splice(index);
    if (data.sets) {
      data.sets['late-set'] = null;
      const sets = await recordedProbe(game, recordings);
      expect(sets.errors).toContainEqual(expect.objectContaining({ url, kind: 'schema', path: ['sets', 'late-set'] }));
      delete data.sets['late-set'];
    }
  }
});
test('single-fetch probes select the newest sets; fetched Magic sets validate all front cards and sealed records', async () => {
  const pokemon = modules.find(m => m.manifest.id === 'pokemon')!;
  const poke = await recordingsFor(pokemon.manifest.id);
  // Set-list order is chronological; the last physical set must win a size-one probe.
  poke['https://api.tcgdex.net/v2/en/sets'] = (poke['https://api.tcgdex.net/v2/en/sets'] as unknown[]).slice(0, 2);
  const pokeUrls: string[] = []; await recordedProbe(pokemon, poke, pokeUrls);
  expect(pokeUrls).toContain('https://api.tcgdex.net/v2/en/sets/base4');
  expect(pokeUrls).not.toContain('https://api.tcgdex.net/v2/en/sets/base1');
  const magic = modules.find(m => m.manifest.id === 'magic')!;
  const mtg = await recordingsFor(magic.manifest.id); const mtgUrls: string[] = [];
  const detail = mtg['https://mtgjson.com/api/v5/NEO.json'] as { data: { cards: unknown[]; sealedProduct: unknown[] } };
  detail.data.cards.push(null); detail.data.sealedProduct.push(null);
  const result = await recordedProbe(magic, mtg, mtgUrls);
  expect(mtgUrls).toContain('https://mtgjson.com/api/v5/NEO.json');
  expect(mtgUrls).not.toContain('https://mtgjson.com/api/v5/KHM.json');
  expect(result.errors).toContainEqual(expect.objectContaining({ path: ['data', 'cards', detail.data.cards.length - 1] }));
  expect(result.errors).toContainEqual(expect.objectContaining({ path: ['data', 'sealedProduct', detail.data.sealedProduct.length - 1] }));
});

test('corrupt primary lists are reported together for all registered modules', async () => {
  const recordings: Record<string, unknown> = {};
  for (const game of modules) {
    Object.assign(recordings, await recordingsFor(game.manifest.id));
    const primary = Array.isArray(game.probeList) ? game.probeList[0] : game.probeList!;
    recordings[primary.url] = null;
  }
  vi.spyOn(games, 'gameModules').mockReturnValue(modules);
  const result = await probeCatalog({ games: modules.map(m => m.manifest.id), cacheDir: tmp(), signal: new AbortController().signal, sleep: async () => {}, fetchImpl: async input => Response.json(recordings[String(input)]) });
  expect(new Set(result.errors.map(e => e.game))).toEqual(new Set(modules.map(m => m.manifest.id)));
});
