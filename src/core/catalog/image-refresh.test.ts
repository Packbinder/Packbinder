import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { pokemon } from '../../../modules/games/pokemon/loader';
import { magic } from '../../../modules/games/magic/loader';
import pokemonData from '../../../modules/games/pokemon/fixtures/responses.json';
import magicData from '../../../modules/games/magic/fixtures/responses.json';
import { catalogDb } from '../../../tests/helpers/catalog';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { catalogGame, catalogItem, catalogSetImport } from '../db/schema/catalog';
import { closeDatabase, openDatabase } from '../db/client';
import * as games from '../modules/games';
import { applyBatch, createApplyRun } from './apply';
import { syncGame } from './sync';
import { activateGeneration, applyRegisterChanges, buildPackage } from './package-build';
import type { PackageEntry } from './package-format';
import type { CatalogRecord } from './records';

const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.restoreAllMocks());
for (const game of [pokemon, magic]) {
  for (const mode of ['instance', 'package'] as const) test(`${game.manifest.id}: ${mode} retries later images despite older refresh and upgrade backlog`, async () => {
    const responses = structuredClone(game === pokemon ? pokemonData : magicData) as Record<string, unknown>;
    if (game === magic) {
      const list = responses['https://mtgjson.com/api/v5/SetList.json'] as { data: { code: string }[] };
      list.data = list.data.filter(s => s.code !== 'PLST');
    }
    const source = game.manifest.primarySource;
    // Every request stays in the recorded fixture; no external server is called.
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      return url in responses ? Response.json(responses[url]) : new Response(null, { status: 404 });
    }) as unknown as typeof fetch;
    const dir = tmp(); const workDir = tmp(); const dataDir = tmp();
    const opts = { dataDir: dir, gameId: game.manifest.id, version: 'test', signal: new AbortController().signal, fetchImpl, sleep: async () => {}, batchSleep: async () => {} };
    const build = (outDir: string) => buildPackage({ games: [game.manifest.id], dataDir, workDir, outDir, fetchImpl, sleep: async () => {} });
    vi.spyOn(games, 'gameModules').mockReturnValue([game]);
    let db;
    if (mode === 'instance') {
      db = await catalogDb(dir, cleanup);
      db.insert(catalogGame).values({ id: game.manifest.id, kind: 'full', enabled: true, updatedAt: 'now' }).run();
      await syncGame(opts);
    } else {
      const outDir = tmp(); await build(outDir);
      await applyRegisterChanges({ dataDir, outDir }); await activateGeneration({ workDir, dataDir });
      db = await openDatabase(join(workDir, 'current'));
    }
    const cards = db.select().from(catalogItem).where(eq(catalogItem.kind, 'card')).all();
    expect(cards.length).toBeGreaterThan(0);
    expect(cards.every(c => c.imageRef === null)).toBe(true);
    // Old sets already have images, but more than a whole run need a details upgrade.
    const run = createApplyRun(game, { now: new Date('2000-01-01') });
    for (let n = 0; n < 110; n++) {
      const key = { source, externalId: `old-${n}` };
      applyBatch(db, run, [
        { type: 'set', keys: [key], code: key.externalId, nameEn: 'Old', itemCount: 1, origin: { keys: source, code: source, nameEn: source } },
        { type: 'card', setKey: key, number: '1', nameEn: 'Old', imageRef: 'old-image', variants: [game.manifest.variants[0].id], sourceKeys: [{ source, externalId: `old-card-${n}` }], priceKeys: [], origin: { keys: source, nameEn: source, imageRef: source } },
        { type: 'set-complete', setKey: key },
      ]);
    }
    // Test both the ordinary rotation and a saturated upgrade budget.
    for (const upgrade of [false, true]) {
      db.update(catalogSetImport).set({ detailsVersion: upgrade ? 0 : 1 }).run();
      const target = cards[0];
      db.update(catalogItem).set({ imageRef: 'existing-image' }).run();
      db.update(catalogItem).set({ imageRef: null }).where(eq(catalogItem.id, target.id)).run();
      db.update(catalogSetImport).set({ detailsVersion: 1, detailsAt: '2099-01-01' }).where(eq(catalogSetImport.setId, target.setId!)).run();
      for (const [url, value] of Object.entries(responses)) {
        if (game === pokemon && /\/en\/cards\//.test(url)) {
          const c = value as { id: string; image?: string }; c.image = `https://assets.tcgdex.net/en/base/${c.id.replace('-', '/')}`;
        }
        if (game === magic && /\/(KHM|NEO|PLST)\.json$/.test(url)) {
          for (const c of (value as { data: { cards: { identifiers?: Record<string, string> }[] } }).data.cards) (c.identifiers ??= {}).scryfallId = '0000579f-7b35-4ed3-b44c-db2a538066fe';
        }
      }
      if (mode === 'instance') {
        const result = await syncGame(opts);
        expect(result.setsCompleted).toBeLessThanOrEqual(game.manifest.detailsUpgradePerRun ?? 10);
        expect(db.select().from(catalogItem).where(eq(catalogItem.id, target.id)).get()?.imageRef).toBeTruthy();
      } else {
        await closeDatabase(db);
        const outDir = tmp(); await build(outDir);
        const payload = JSON.parse(await readFile(join(outDir, 'payload.json'), 'utf8')) as { entries: Record<string, PackageEntry[]> };
        expect(payload.entries[game.manifest.id].find(e => e.id === target.id)?.fields.imageRef?.value).toBeTruthy();
        await applyRegisterChanges({ dataDir, outDir }); await activateGeneration({ workDir, dataDir });
        db = await openDatabase(join(workDir, 'current'));
      }
      db.update(catalogItem).set({ imageRef: null }).where(eq(catalogItem.id, target.id)).run();
    }
    if (mode === 'package') await closeDatabase(db);
  });
}

for (const blocked of [false, true]) test(`recent image retries pass 80 old image-less sets${blocked ? ' and rotate past a newer permanently image-less set' : ''}`, async () => {
  const dir = tmp(); const db = await catalogDb(dir, cleanup);
  db.insert(catalogGame).values({ id: 'pokemon', kind: 'full', enabled: true, updatedAt: 'now' }).run();
  const sets = Array.from({ length: 80 }, (_, n) => ({ code: `old-${n}`, releaseDate: '2000-01-01' }));
  sets.push({ code: 'new-with-image', releaseDate: '2026-11-08' });
  if (blocked) sets.push({ code: 'new-without-image', releaseDate: '2026-11-13' });
  const source = 'tcgdex';
  const records = (set: typeof sets[number], image = false): CatalogRecord[] => {
    const key = { source, externalId: set.code };
    return [
      { type: 'set' as const, keys: [key], code: set.code, nameEn: set.code, releaseDate: set.releaseDate, itemCount: 1, origin: { keys: source, code: source, nameEn: source } },
      { type: 'card' as const, setKey: key, number: '1', nameEn: set.code, variants: ['normal'], sourceKeys: [{ source, externalId: `${set.code}-1` }], priceKeys: [], origin: { keys: source, nameEn: source, ...(image ? { imageRef: source } : {}) }, ...(image ? { imageRef: 'base/base1/1' } : {}) },
      { type: 'set-complete' as const, setKey: key },
    ];
  };
  for (const set of sets) {
    const firstImport = set.code === 'new-without-image' ? '2026-11-13' : set.code === 'new-with-image' ? '2026-11-12' : '2026-11-01';
    applyBatch(db, createApplyRun(pokemon, { now: new Date(`${firstImport}T00:00:00Z`) }), records(set));
  }
  const attempted: string[] = [];
  vi.spyOn(games, 'gameModules').mockReturnValue([{ ...pokemon, async *load(ctx) {
    // Isolate the reserved image slot from the ordinary ten-set refresh.
    const retry = await ctx.known.setsToRefresh(1);
    for (const key of retry) {
      attempted.push(key.externalId);
      yield* records(sets.find(s => s.code === key.externalId)!, key.externalId === 'new-with-image');
    }
  } }]);
  const opts = { dataDir: dir, gameId: 'pokemon', version: 'test', signal: new AbortController().signal, now: () => Date.parse('2026-11-14T12:00:00Z'), batchSleep: async () => {}, fetchImpl: (async () => { throw new Error('No network allowed'); }) as typeof fetch };
  await syncGame(opts);
  if (blocked) await syncGame({ ...opts, now: () => opts.now() + 60_000 });
  expect(attempted).toEqual(blocked ? ['new-without-image', 'new-with-image'] : ['new-with-image']);
  expect(db.select().from(catalogItem).all().find(c => c.nameEn === 'new-with-image')?.imageRef).toBe('base/base1/1');
});
