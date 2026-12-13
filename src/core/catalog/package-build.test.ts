import { scaled } from '../../../tests/helpers/time';
import { createYugioh } from '../../../modules/games/yugioh/loader';
import yugiohResponses from '../../../modules/games/yugioh/fixtures/responses.json';
import yugiohRecording from '../../../modules/games/yugioh/fixtures/recording.json';
import { cyberpunk } from '../../../modules/games/cyberpunk/loader';
import cyberpunkResponses from '../../../modules/games/cyberpunk/fixtures/responses.json';
import cyberpunkRecording from '../../../modules/games/cyberpunk/fixtures/recording.json';
import { eq } from 'drizzle-orm';
import { openDatabase, closeDatabase } from '../db/client';
import * as sources from '../modules/sources';
import { pokemon, pokemonWithSealedMapping } from '../../../modules/games/pokemon/loader';
import { lorcana } from '../../../modules/games/lorcana/loader';
import { magic } from '../../../modules/games/magic/loader';
import { onePiece } from '../../../modules/games/one-piece/loader';
import { riftbound } from '../../../modules/games/riftbound/loader';
import pokemonResponses from '../../../modules/games/pokemon/fixtures/responses.json';
import lorcanaResponses from '../../../modules/games/lorcana/fixtures/responses.json';
import lorcanaRecording from '../../../modules/games/lorcana/fixtures/recording.json';
import magicResponses from '../../../modules/games/magic/fixtures/responses.json';
import oneResponses from '../../../modules/games/one-piece/fixtures/responses.json';
import oneCards from '../../../modules/games/one-piece/fixtures/cards.json';
import riftResponses from '../../../modules/games/riftbound/fixtures/responses.json';
import riftCards from '../../../modules/games/riftbound/fixtures/cards.json';
import { digimon } from '../../../modules/games/digimon/loader';
import digimonResponses from '../../../modules/games/digimon/fixtures/responses.json';
import digimonCards from '../../../modules/games/digimon/fixtures/cards.json';
import { vanguard } from '../../../modules/games/vanguard/loader';
import vanguardResponses from '../../../modules/games/vanguard/fixtures/responses.json';
import { priceScope } from '../pricing/visibility';
import { applyBatch, createApplyRun } from './apply';
import { moduleContext } from '../../../tests/helpers/module-context';
import { catalogDb } from '../../../tests/helpers/catalog';
import { catalogGame, catalogItem, catalogPriceKey, catalogSourceKey } from '../db/schema/catalog';
import { importPackage } from './package-import';
import type { PackageEntry } from './package-format';
import { canonicalHash, type CatalogRecord } from './records';
import type { GameModule } from '../modules/game-module';
function fixtureModule(module: GameModule, responses: Record<string, unknown>): GameModule {
  return { manifest: module.manifest, load: ctx => module.load({ ...ctx, fetchJson: moduleContext(responses).ctx.fetchJson }) };
}
function lorcanaData() {
  const d = structuredClone(lorcanaResponses); for (const p of d['https://downloads.s3.cardmarket.com/productCatalog/productList/products_nonsingles_19.json'].products) p.categoryName = lorcanaRecording.categories[Number(p.categoryName.split(' ').at(-1))]; return d;
}
// One gallery page with the true total: a complete Riftbound snapshot (see modules/games/riftbound/loader.test.ts).
function riftData() {
  const d = structuredClone({ ...riftResponses, ...riftCards }) as unknown as Record<string, { data: unknown[]; metadata: { totalItems: number } }>; const [first, second] = Object.keys(riftCards).filter(u => u.includes('gallery'));
  d[first].data.push(...d[second].data); d[first].metadata.totalItems = d[first].data.length; delete d[second]; return d;
}
function magicData() { const d = structuredClone(magicResponses); d['https://mtgjson.com/api/v5/SetList.json'].data = d['https://mtgjson.com/api/v5/SetList.json'].data.filter(s => s.code !== 'PLST'); return d; }
import { join } from 'node:path';
import { readFile, rm, rename, readlink, appendFile, cp, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { expect, test, vi, afterEach } from 'vitest';
import { useTmpDir, useCleanup } from '../../../tests/helpers/tmp';
import { buildPackage, applyRegisterChanges, activateGeneration, sealPackage, nextVersion } from './package-build';
import { checkCatalogData, readCatalogData, writeCatalogData } from './catalog-data';
import { moduleFixture, numbered, setRecord, card } from '../../../tests/helpers/catalog';
import * as games from '../modules/games';
import { testKeys } from '../../../tests/helpers/catalog-package';
import { verifyPackage } from './package-verify';
import * as fetcher from './fetch';
const tmp = useTmpDir(); const cleanup = useCleanup(); afterEach(() => vi.restoreAllMocks());
const fakeFetch: typeof fetch = async () => { throw new Error('No network allowed'); };
vi.mock('node:fs/promises', async importOriginal => {
  const fs = await importOriginal<typeof import('node:fs/promises')>();
  return { ...fs, rename: vi.fn(fs.rename) };
});
test('register first, failed push leaves current unchanged; restart and deleted work folder restore identical IDs and content', async () => {
  vi.spyOn(games, 'gameModules').mockReturnValue([moduleFixture]);
  const dataDir = tmp(); const workDir = tmp(); let outDir = tmp();
  const options = () => ({ games: ['demo-game'], dataDir, workDir, outDir, fetchImpl: fakeFetch });
  const first = await buildPackage(options()); expect(first.status.registerChanged).toBe(true);
  expect(first.report).toMatchObject({ phases: { fetchMs: expect.any(Number), reconcileMs: expect.any(Number), exportMs: expect.any(Number), registerProposalMs: expect.any(Number) } });
  expect(JSON.parse(await readFile(join(outDir, 'report.json'), 'utf8')).phases).toEqual(first.report.phases);
  await expect(readFile(join(workDir, 'current/packbinder.sqlite'))).rejects.toThrow();
  await expect(activateGeneration({ workDir, dataDir })).rejects.toThrow(/Register/);
  await applyRegisterChanges({ dataDir, outDir });
  const ids = (await readCatalogData(dataDir)).registry.map(r => r.id); expect(ids).toHaveLength(2);
  // Simulate push succeeding, then interruption before activate: the next build reuses the register.
  outDir = tmp(); const second = await buildPackage(options());
  expect(second.status.registerChanged).toBe(false); expect(second.contentHash).toBe(first.contentHash);
  await activateGeneration({ workDir, dataDir });
  const activationReport = JSON.parse(await readFile(join(workDir, 'report.json'), 'utf8'));
  expect(activationReport.activateMaxRSS).toBeGreaterThan(0);
  expect(activationReport).toEqual(JSON.parse(await readFile(join(outDir, 'report.json'), 'utf8')));
  expect(activationReport.maxRSS).toBe(second.report.maxRSS);
  await rm(workDir, { recursive: true, force: true });
  outDir = tmp(); const restored = await buildPackage(options());
  expect(restored.contentHash).toBe(first.contentHash); expect((await readCatalogData(dataDir)).registry.map(r => r.id)).toEqual(ids);
  await sealPackage({ outDir, version: '20261020.1', dataCommit: 'test-commit', signingKeyFile: join(testKeys, '../test.key') });
  const verified = await verifyPackage(join(outDir, 'package'), testKeys); await verified.cleanup();
  const repeatedOut = tmp(); const repeated = await buildPackage({ ...options(), publishedDir: join(outDir, 'package'), outDir: repeatedOut });
  expect(repeated.status.packageChanged).toBe(false);
  await expect(sealPackage({ outDir: repeatedOut, version: '20261020.1', dataCommit: 'test', signingKeyFile: join(testKeys, '../test.key') })).rejects.toThrow(/Version/);
});
test('versions are derived from published package, stale seal rejected', async () => {
  expect(nextVersion('20261020.9', new Date('2026-10-20T00:00:00Z'))).toBe('20261020.10');
  expect(nextVersion('20261020.10', new Date('2026-10-19T00:00:00Z'))).toBe('20261020.11');
});

test('identical recorded sources keep sealed membership, content hash and findings across rotating refreshes', async () => {
  const responses = structuredClone(pokemonResponses);
  const singles: { idProduct: number; idExpansion: number; name: string; categoryName: string }[] = [];
  let productId = 990000;
  for (const code of ['base1', 'base4']) {
    const set = responses[`https://api.tcgdex.net/v2/en/sets/${code}` as keyof typeof responses] as { cards: { id: string }[]; cardCount: { total: number } };
    if (code === 'base4') set.cards = set.cards.slice(0, 1);
    set.cardCount.total = set.cards.length;
    for (const brief of set.cards) {
      const c = responses[`https://api.tcgdex.net/v2/en/cards/${brief.id}` as keyof typeof responses] as unknown as { thirdParty: { cardmarket: number }; variants_detailed: unknown[] };
      c.thirdParty = { cardmarket: ++productId }; c.variants_detailed = [];
      singles.push({ idProduct: productId, idExpansion: 990, name: 'Synthetic Single', categoryName: 'Synthetic' });
    }
  }
  responses['https://downloads.s3.cardmarket.com/productCatalog/productList/products_singles_6.json'].products = singles;
  responses['https://downloads.s3.cardmarket.com/productCatalog/productList/products_nonsingles_6.json'].products = [{ idProduct: 999999, idExpansion: 990, name: 'Synthetic Booster', categoryName: 'Pokémon Booster' }];
  const recorded = fixtureModule(pokemon, responses);
  vi.spyOn(games, 'gameModules').mockReturnValue([{ ...recorded, load: ctx => recorded.load({ ...ctx, known: { ...ctx.known, setsToRefresh: async () => [{ source: 'tcgdex', externalId: 'base4' }] } }) }]);
  const dataDir = tmp(); const workDir = tmp(); const outDir = tmp();
  const options = { games: ['pokemon'], dataDir, workDir, fetchImpl: fakeFetch };
  const first = await buildPackage({ ...options, outDir });
  const payload = JSON.parse(await readFile(join(outDir, 'payload.json'), 'utf8')) as { entries: Record<string, PackageEntry[]> };
  const baseSet = payload.entries.pokemon.find(e => e.kind === 'set' && e.keys.some(k => k.source === 'tcgdex' && k.externalId === 'base1'))!;
  expect(payload.entries.pokemon.find(e => e.kind === 'sealed')?.setId).toBe(baseSet.id);
  await applyRegisterChanges({ dataDir, outDir }); await activateGeneration({ workDir, dataDir });
  await sealPackage({ outDir, version: '20261022.1', dataCommit: 'test', signingKeyFile: join(testKeys, '../test.key') });
  const repeated = await buildPackage({ ...options, outDir: tmp(), publishedDir: join(outDir, 'package') });
  expect(repeated.contentHash).toBe(first.contentHash);
  expect(repeated.status).toMatchObject({ packageChanged: false, registerChanged: false });
  expect(repeated.report.findings).toEqual(first.report.findings);
});

test('ambiguities survive skipped cards with registered IDs and disappear when the card is corrected', async () => {
  let stage = 0;
  vi.spyOn(games, 'gameModules').mockReturnValue([{ manifest: moduleFixture.manifest, async *load() {
    yield setRecord; yield card();
    if (stage !== 1) yield card({ number: '2', sourceKeys: [{ source: 'demo-source', externalId: 'second' }, { source: 'cardmarket', externalId: stage === 2 ? '101' : '100' }], priceKeys: [] });
  } }]);
  const dataDir = tmp(); const workDir = tmp(); const outDir = tmp();
  const options = { games: ['demo-game'], dataDir, workDir, fetchImpl: fakeFetch };
  const first = await buildPackage({ ...options, outDir });
  expect(first.report.ambiguousKeys).toBe(1);
  const ids = (await readCatalogData(join(outDir, 'register-changes'))).registry.map(r => r.id);
  expect(ids).toContain(first.report.findings[0].ownerId);
  expect(ids).toContain(first.report.findings[0].itemId);
  await applyRegisterChanges({ dataDir, outDir }); await activateGeneration({ workDir, dataDir });
  await sealPackage({ outDir, version: '20261022.1', dataCommit: 'test', signingKeyFile: join(testKeys, '../test.key') });
  stage = 1;
  const repeated = await buildPackage({ ...options, outDir: tmp(), publishedDir: join(outDir, 'package') });
  expect(repeated.status.packageChanged).toBe(false);
  expect(repeated.report.findings).toEqual(first.report.findings);
  expect(repeated.contentHash).toBe(first.contentHash);
  stage = 2;
  const corrected = await buildPackage({ ...options, outDir: tmp(), publishedDir: join(outDir, 'package') });
  expect(corrected.report.ambiguousKeys).toBe(0);
});

test('nine recorded modules export only licensed fields; Lorcana cards are keyOnly, Pokémon and sealed prices import offline', async () => {
  const cyberpunkData = structuredClone(cyberpunkResponses);
  for (const p of cyberpunkData['https://downloads.s3.cardmarket.com/productCatalog/productList/products_nonsingles_23.json'].products) p.categoryName = cyberpunkRecording.categories[Number(p.categoryName.split(' ').at(-1))];
  const yugiohData = structuredClone(yugiohResponses);
  for (const p of yugiohData['https://downloads.s3.cardmarket.com/productCatalog/productList/products_nonsingles_3.json'].products) p.categoryName = yugiohRecording.categories[Number(p.categoryName.split(' ').at(-1))];
  const modules = [fixtureModule(createYugioh({mappings:new Map(),expansions:new Map()}), yugiohData), fixtureModule(cyberpunk, cyberpunkData), fixtureModule(pokemon, pokemonResponses), fixtureModule(lorcana, lorcanaData()), fixtureModule(magic, magicData()), fixtureModule(onePiece, { ...oneResponses, ...oneCards }), fixtureModule(riftbound, riftData()), fixtureModule(digimon, { ...digimonResponses, ...digimonCards }), fixtureModule(vanguard, vanguardResponses)];
  vi.spyOn(games, 'gameModules').mockReturnValue(modules);
  const dataDir = tmp(); const workDir = tmp(); const outDir = tmp();
  await buildPackage({ games: modules.map(m => m.manifest.id), dataDir, workDir, outDir, fetchImpl: fakeFetch });
  const payload = JSON.parse(await readFile(join(outDir, 'payload.json'), 'utf8')) as { entries: Record<string, PackageEntry[]> };
  expect(payload.entries.yugioh.filter(e=>e.kind==='card').length).toBeGreaterThan(0);
  expect(payload.entries.yugioh.filter(e=>e.kind==='card').every(e=>e.keyOnly&&!e.fields.number&&!e.fields.rarity&&!e.fields.imageRef)).toBe(true);
  expect(payload.entries.cyberpunk.length).toBeGreaterThan(2);
  expect(payload.entries.cyberpunk.filter(e => e.kind === 'card').every(e => e.keyOnly && !Object.keys(e.fields).length && !e.numberKey && !e.variants)).toBe(true);
  // Riftbound (Spec §2.2, Befund 3): gallery cards and sets only with keys; Cardmarket sealed keeps its licensed fields.
  const rift = payload.entries.riftbound;
  expect(rift.filter(e => e.kind === 'card').length).toBeGreaterThan(5);
  expect(rift.filter(e => e.kind !== 'sealed').every(e => e.keyOnly && !Object.keys(e.fields).length && !e.numberKey && !e.variants && !e.setId)).toBe(true);
  expect(rift.filter(e => e.kind === 'card').some(e => e.keys.some(k => k.source === 'cardmarket') && e.priceKeys.some(k => k.field === 'trend-foil'))).toBe(true);
  const riftSealed = rift.filter(e => e.kind === 'sealed');
  expect(riftSealed.length).toBeGreaterThan(5);
  expect(riftSealed.every(e => !e.keyOnly && e.fields.nameEn?.origin === 'cardmarket' && e.category && !e.setId)).toBe(true);
  expect(payload.entries.lorcana.length).toBeGreaterThan(5);
  expect(payload.entries.lorcana.some(e => e.priceKeys.some(k => k.source === 'cardmarket'))).toBe(true);
  expect(payload.entries.lorcana.filter(e => e.kind !== 'sealed').every(e => e.keyOnly && !Object.keys(e.fields).length && !e.numberKey && !e.variants)).toBe(true);
  // Sealed keyed by Cardmarket keeps Cardmarket's licensed name unless it hangs in a keys-only set (keyOnly per object, Spec Riftbound §2.2).
  for (const game of ['lorcana', 'cyberpunk']) expect(payload.entries[game].filter(e => e.kind === 'sealed').every(e => e.keyOnly ? !Object.keys(e.fields).length : e.fields.nameEn?.origin === 'cardmarket' && Object.keys(e.fields).join() === 'nameEn' && !e.setId), game).toBe(true);
  expect(payload.entries.pokemon.filter(e => e.kind === 'card').every(e => !e.keyOnly)).toBe(true);
  expect(payload.entries['one-piece'].some(e => e.priceKeys.some(p => p.variant === '' && p.field === 'trend'))).toBe(true);
  // One Piece (Spec §2.3): cards keyOnly with Cardmarket name and own variant, never number, rarity or anything from punk-records;
  // a set named by the table goes in with name and code, a set named from punk-records only with its keys.
  const one = payload.entries['one-piece'];
  expect(one.filter(e => e.kind === 'card').length).toBe(oneCards['https://downloads.s3.cardmarket.com/productCatalog/productList/products_singles_18.json'].products.length);
  expect(one.filter(e => e.kind === 'card').every(e => e.keyOnly && !e.numberKey && Object.keys(e.fields).sort().join() === 'nameEn,variants' && e.fields.nameEn?.origin === 'cardmarket' && e.fields.variants?.origin === 'packbinder')).toBe(true);
  expect(one.flatMap(e => Object.values(e.fields)).some(f => f?.origin === 'punkrecords')).toBe(false);
  const oneSet = (exp: string) => one.find(e => e.kind === 'set' && e.keys.some(k => k.source === 'cardmarket' && k.externalId === exp))!;
  expect([oneSet('5229').keyOnly, oneSet('5229').fields.nameEn, oneSet('5229').fields.code]).toEqual([false, { value: 'Romance Dawn', origin: 'cardmarket' }, { value: 'CM5229', origin: 'packbinder' }]);
  expect([oneSet('6678').keyOnly, oneSet('6678').fields.nameEn]).toEqual([true, undefined]);
  const oneSealed = one.filter(e => e.kind === 'sealed');
  expect(oneSealed.every(e => !e.keyOnly && e.fields.nameEn?.origin === 'cardmarket' && (!e.setId || e.setId === oneSet('5229').id || e.setId === oneSet('5484').id || e.setId === oneSet('5427').id))).toBe(true);
  // Digimon (Spec Digimon und Vanguard §2.2): like One Piece, nothing from digimoncard.io; a table set with name and code, a set named
  // from digimoncard.io only with its keys. Vanguard: sealed only, every product with its Cardmarket name and category.
  const digi = payload.entries.digimon;
  expect(digi.filter(e => e.kind === 'card').length).toBe(digimonCards['https://downloads.s3.cardmarket.com/productCatalog/productList/products_singles_17.json'].products.length);
  expect(digi.filter(e => e.kind === 'card').every(e => e.keyOnly && !e.numberKey && Object.keys(e.fields).sort().join() === 'nameEn,variants' && e.fields.nameEn?.origin === 'cardmarket' && e.fields.variants?.origin === 'packbinder')).toBe(true);
  expect(digi.flatMap(e => Object.values(e.fields)).some(f => f?.origin === 'digimoncardio')).toBe(false);
  const digiSet = (exp: string) => digi.find(e => e.kind === 'set' && e.keys.some(k => k.source === 'cardmarket' && k.externalId === exp))!;
  expect([digiSet('4990').keyOnly, digiSet('4990').fields.nameEn, digiSet('4990').fields.code]).toEqual([false, { value: 'Battle Of Omni', origin: 'cardmarket' }, { value: 'CM4990', origin: 'packbinder' }]);
  expect([digiSet('5251').keyOnly, digiSet('5251').fields.nameEn]).toEqual([true, undefined]);
  const digiSealed = digi.filter(e => e.kind === 'sealed');
  expect(digiSealed.length).toBeGreaterThan(5);
  expect(digiSealed.every(e => !e.keyOnly && e.fields.nameEn?.origin === 'cardmarket' && e.category && (!e.setId || e.setId === digiSet('4990').id))).toBe(true);
  expect(digiSealed.some(e => e.setId === digiSet('4990').id)).toBe(true);
  const van = payload.entries.vanguard;
  expect(van.length).toBeGreaterThan(5);
  expect(van.every(e => e.kind === 'sealed' && !e.keyOnly && e.fields.nameEn?.origin === 'cardmarket' && e.category && !e.setId && e.priceKeys.some(p => p.field === 'trend'))).toBe(true);
  expect(payload.entries.pokemon.some(e => e.kind === 'sealed' && e.priceKeys.some(p => p.variant === ''))).toBe(true);
  for (const rows of Object.values(payload.entries)) for (const e of rows) {
    expect(Object.keys(e)).not.toContain('slug');
    for (const [field, value] of Object.entries(e.fields)) if (value?.origin === 'cardmarket') expect(field).toBe('nameEn');
  }
  const register = await readCatalogData(join(outDir, 'register-changes')); expect(JSON.stringify(register)).not.toContain('slug');
  await applyRegisterChanges({ dataDir, outDir }); await activateGeneration({ workDir, dataDir });
  await sealPackage({ outDir, version: '20261020.1', dataCommit: 'test', signingKeyFile: join(testKeys, '../test.key') });
  const db = await catalogDb(tmp(), cleanup);
  for (const m of modules) db.insert(catalogGame).values({ id: m.manifest.id, kind: m.manifest.kind, enabled: true, updatedAt: 'now' }).run();
  await importPackage(db, join(outDir, 'package'), { games: modules.map(m => m.manifest.id), keysDir: testKeys, signal: new AbortController().signal });
  expect(db.select().from(catalogItem).all().filter(i => i.gameId === 'pokemon' && i.kind === 'card')).toHaveLength(payload.entries.pokemon.filter(e => e.kind === 'card').length);
  expect(db.select().from(catalogItem).all().filter(i => i.gameId === 'lorcana').every(i => i.kind === 'sealed')).toBe(true);
  // A fresh instance without network gets every Riftbound sealed object from the package, and no card fields.
  expect(db.select().from(catalogItem).all().filter(i => i.gameId === 'riftbound').map(i => i.kind)).toEqual(riftSealed.map(() => 'sealed'));
  // One Piece the same: every sealed object, also of an expansion without table entry; no card without network.
  expect(db.select().from(catalogItem).all().filter(i => i.gameId === 'one-piece').map(i => i.kind)).toEqual(oneSealed.map(() => 'sealed'));
  expect(db.select().from(catalogItem).all().filter(i => i.gameId === 'one-piece' && i.setId).length).toBe(oneSealed.filter(e => e.setId).length);
  for (const [game, sealed] of [['digimon', digiSealed], ['vanguard', van]] as const) expect(db.select().from(catalogItem).all().filter(i => i.gameId === game).map(i => i.kind), game).toEqual(sealed.map(() => 'sealed'));
  // Existing local Lorcana metadata stays private; the package repairs only its price-key mappings.
  const local = await catalogDb(tmp(), cleanup);
  local.insert(catalogGame).values({ id: 'lorcana', kind: 'full', enabled: true, updatedAt: 'now' }).run();
  const records: CatalogRecord[] = []; for await (const row of modules.find(m => m.manifest.id === 'lorcana')!.load(moduleContext(lorcanaData()).ctx)) records.push(row);
  applyBatch(local, createApplyRun(lorcana, { now: new Date() }), records);
  local.delete(catalogPriceKey).run();
  await importPackage(local, join(outDir, 'package'), { games: ['lorcana'], keysDir: testKeys, signal: new AbortController().signal });
  expect(local.select().from(catalogPriceKey).all().some(k => k.source === 'cardmarket')).toBe(true);

  expect(db.select().from(catalogPriceKey).all().some(p => p.variant === '')).toBe(true);
  const second = await buildPackage({ games: modules.map(m => m.manifest.id), dataDir, workDir, outDir: tmp(), publishedDir: join(outDir, 'package'), fetchImpl: fakeFetch });
  expect(second.status).toMatchObject({ packageChanged: false, registerChanged: false });
}, scaled(15_000));

test.each([5, 60])('set move detection uses all 100 delivered cards: %i shared keys', async shared => {
  const dataDir = tmp(); const workDir = tmp(); let outDir = tmp(); let moved = false; let empty = false;
  const fixtureGame: GameModule = { manifest: { ...moduleFixture.manifest, primarySource: 'demo-alt' }, async *load(): AsyncGenerator<CatalogRecord> {
    yield { type: 'set', keys: [{ source: 'demo-alt', externalId: moved ? 'new' : 'old' }], code: moved ? 'NEW' : 'OLD', nameEn: 'Synthetic Set', origin: { keys: 'demo-alt', code: 'demo-alt', nameEn: 'demo-alt' } };
    for (let i = 0; i < (empty ? 0 : 100); i++) yield { type: 'card', setKey: { source: 'demo-alt', externalId: moved ? 'new' : 'old' }, number: String(i), nameEn: 'Synthetic Card', variants: ['plain'], sourceKeys: [{ source: 'demo-alt', externalId: `${moved ? 'new' : 'old'}-${i}` }, { source: 'demo-source', externalId: moved && i >= shared ? `new-other-${i}` : `shared-${i}` }], priceKeys: [], origin: { keys: 'demo-alt', number: 'demo-alt', nameEn: 'demo-alt', variants: 'demo-alt' } };
    yield { type: 'set-complete', setKey: { source: 'demo-alt', externalId: moved ? 'new' : 'old' } };
  } };
  vi.spyOn(games, 'gameModules').mockReturnValue([fixtureGame]);
  const options = () => ({ games: ['demo-game'], dataDir, workDir, outDir, fetchImpl: fakeFetch });
  await buildPackage(options()); await applyRegisterChanges({ dataDir, outDir }); await activateGeneration({ workDir, dataDir });
  await sealPackage({ outDir, version: '20261020.1', dataCommit: 'test', signingKeyFile: join(testKeys, '../test.key') });
  const publishedDir = join(outDir, 'package');
  moved = true; outDir = tmp(); const next = await buildPackage({ ...options(), publishedDir });
  if (shared === 60) expect(next.status).toMatchObject({ packageChanged: false, newFindings: true });
  expect(next.report.findings.some(f => f.reason === 'möglicher Set-Umzug')).toBe(shared === 60);
  const registry = await readCatalogData(join(outDir, 'register-changes'));
  expect(registry.mappings.some(m => m.keyspace === 'set' && m.externalId === 'new')).toBe(shared !== 60);
  if (shared === 60) {
    await applyRegisterChanges({ dataDir, outDir }); await activateGeneration({ workDir, dataDir }); empty = true; outDir = tmp();
    const current = await buildPackage({ ...options(), publishedDir });
    expect(current.report.findings.some(f => f.reason === 'möglicher Set-Umzug')).toBe(false);
  }
});

test('blocked only key stays unassigned on repeated builds, and fields without provenance are absent', async () => {
  const dataDir = tmp(); const workDir = tmp(); let outDir = tmp();
  const fixtureGame: GameModule = { manifest: moduleFixture.manifest, async *load(ctx) { for await (const row of moduleFixture.load(ctx)) { if (row.type === 'card') { const origin = { ...row.origin }; delete origin.nameDe; yield { ...row, origin }; } else yield row; } } };
  vi.spyOn(games, 'gameModules').mockReturnValue([fixtureGame]);
  const data = await readCatalogData(dataDir); data.blocked.push({ game: 'demo-game', keyspace: 'set', source: 'demo-source', externalId: 'set', reason: 'test', since: '20261020.1' });
  await writeCatalogData(dataDir, data);
  await buildPackage({ games: ['demo-game'], dataDir, workDir, outDir, fetchImpl: fakeFetch });
  expect((await readCatalogData(join(outDir, 'register-changes'))).registry.some(r => r.kind === 'set')).toBe(false);
  data.blocked = []; await writeCatalogData(dataDir, data); outDir = tmp();
  await buildPackage({ games: ['demo-game'], dataDir, workDir, outDir, fetchImpl: fakeFetch });
  const payload = JSON.parse(await readFile(join(outDir, 'payload.json'), 'utf8')) as { entries: Record<string, PackageEntry[]> };
  expect(payload.entries['demo-game'].find(e => e.kind === 'card')?.fields).not.toHaveProperty('nameDe');
});

test('proven primary key switch preserves ID and records former, unproven switch reports candidate', async () => {
  const dataDir = tmp(); const workDir = tmp(); let outDir = tmp(); let changed = false; let proof = true;
  const fixtureGame: GameModule = { manifest: { ...moduleFixture.manifest, primarySource: 'demo-alt' }, async *load(): AsyncGenerator<CatalogRecord> {
    yield { type: 'set', keys: [{ source: 'demo-alt', externalId: 'set' }], code: 'S', nameEn: 'Synthetic', origin: { keys: 'demo-alt', code: 'demo-alt', nameEn: 'demo-alt' } };
    yield { type: 'card', setKey: { source: 'demo-alt', externalId: 'set' }, number: '1', nameEn: 'Synthetic', variants: ['plain'], sourceKeys: [{ source: 'demo-alt', externalId: changed ? 'new' : 'old' }, ...(proof ? [{ source: 'demo-source', externalId: 'proof' }] : [])], priceKeys: [], origin: { keys: 'demo-alt', number: 'demo-alt', nameEn: 'demo-alt', variants: 'demo-alt' } };
  } };
  vi.spyOn(games, 'gameModules').mockReturnValue([fixtureGame]);
  const options = () => ({ games: ['demo-game'], dataDir, workDir, outDir, fetchImpl: fakeFetch });
  await buildPackage(options()); await applyRegisterChanges({ dataDir, outDir }); await activateGeneration({ workDir, dataDir });
  const old = (await readCatalogData(dataDir)).mappings.find(m => m.externalId === 'old')!;
  changed = true; outDir = tmp(); await buildPackage(options());
  const next = await readCatalogData(join(outDir, 'register-changes'));
  expect(next.mappings.find(m => m.externalId === 'new')?.id).toBe(old.id);
  expect(next.mappings.find(m => m.externalId === 'old')?.status).toBe('former');
  proof = false; outDir = tmp(); const unproven = await buildPackage(options());
  expect(unproven.report.findings.some(f => f.reason === 'Dublette')).toBe(true);
});

test('source rights withdrawal removes keys and revocations, keeps allocated IDs', async () => {
  vi.spyOn(games, 'gameModules').mockReturnValue([moduleFixture]); const dataDir = tmp(); const workDir = tmp(); let outDir = tmp();
  const options = () => ({ games: ['demo-game'], dataDir, workDir, outDir, fetchImpl: fakeFetch });
  await buildPackage(options()); await applyRegisterChanges({ dataDir, outDir }); await activateGeneration({ workDir, dataDir });
  const before = await readCatalogData(dataDir); const originalSources = sources.sourceModules();
  vi.spyOn(sources, 'sourceModules').mockReturnValue(originalSources.map(s => s.id === 'demo-source' ? { ...s, packageFields: s.packageFields.filter(f => f !== 'keys') } : s));
  outDir = tmp(); await buildPackage(options());
  const after = await readCatalogData(join(outDir, 'register-changes'));
  expect(after.registry).toEqual(before.registry); expect(after.mappings.some(m => m.source === 'demo-source')).toBe(false); expect(after.revocations).toEqual([]);
});

test('apply-register rejects a concurrently changed register', async () => {
  vi.spyOn(games, 'gameModules').mockReturnValue([moduleFixture]); const dataDir = tmp(); const workDir = tmp(); const outDir = tmp();
  await buildPackage({ games: ['demo-game'], dataDir, workDir, outDir, fetchImpl: fakeFetch });
  const data = await readCatalogData(dataDir); data.registry.push({ id: '01K80000000000000000000999', game: 'demo-game', kind: 'set', createdAt: 'now' }); await writeCatalogData(dataDir, data);
  await expect(applyRegisterChanges({ dataDir, outDir })).rejects.toThrow(/geändert/);
});

test('simulated failed push leaves an existing current database byte-for-byte unchanged', async () => {
  const dataDir = tmp(); const workDir = tmp(); let outDir = tmp(); let extra = false;
  const fixtureGame: GameModule = { manifest: moduleFixture.manifest, async *load(ctx) { yield* moduleFixture.load(ctx); if (extra) yield numbered(99); } };
  vi.spyOn(games, 'gameModules').mockReturnValue([fixtureGame]);
  const options = () => ({ games: ['demo-game'], dataDir, workDir, outDir, fetchImpl: fakeFetch });
  await buildPackage(options()); await applyRegisterChanges({ dataDir, outDir }); await activateGeneration({ workDir, dataDir });
  const before = await readFile(join(workDir, 'current/packbinder.sqlite')); const registryBefore = await readCatalogData(dataDir);
  extra = true; outDir = tmp(); const pending = await buildPackage(options()); expect(pending.status.registerChanged).toBe(true);
  // The simulated push fails: do not activate or apply the proposed register.
  expect(await readFile(join(workDir, 'current/packbinder.sqlite'))).toEqual(before); expect(await readCatalogData(dataDir)).toEqual(registryBefore);
  outDir = tmp(); await buildPackage(options()); await applyRegisterChanges({ dataDir, outDir }); await activateGeneration({ workDir, dataDir });
  const after = await readCatalogData(dataDir); expect(after.registry.length).toBe(registryBefore.registry.length + 1); expect(new Set(after.registry.map(r => r.id)).size).toBe(after.registry.length);
});

test('a former register key stays former when the source skips unchanged cards', async () => {
  const dataDir = tmp(); const workDir = tmp(); let outDir = tmp(); let skip = false;
  const fixtureGame: GameModule = { manifest: { ...moduleFixture.manifest, primarySource: 'demo-alt' }, async *load(): AsyncGenerator<CatalogRecord> {
    yield { type: 'set', keys: [{ source: 'demo-alt', externalId: 'set' }], code: 'S', nameEn: 'Synthetic Set', origin: { keys: 'demo-alt', code: 'demo-alt', nameEn: 'demo-alt' } };
    if (!skip) yield { type: 'card', setKey: { source: 'demo-alt', externalId: 'set' }, number: '1', nameEn: 'Synthetic Card', variants: ['plain'], sourceKeys: [{ source: 'demo-alt', externalId: 'old' }], priceKeys: [], origin: { keys: 'demo-alt', number: 'demo-alt', nameEn: 'demo-alt', variants: 'demo-alt' } };
  } };
  vi.spyOn(games, 'gameModules').mockReturnValue([fixtureGame]);
  const options = () => ({ games: ['demo-game'], dataDir, workDir, outDir, fetchImpl: fakeFetch });
  await buildPackage(options()); await applyRegisterChanges({ dataDir, outDir }); await activateGeneration({ workDir, dataDir });
  const data = await readCatalogData(dataDir); const old = data.mappings.find(m => m.externalId === 'old')!; old.status = 'former'; data.mappings.push({ ...old, externalId: 'new', status: 'active' }); await writeCatalogData(dataDir, data);
  const db = await openDatabase(join(workDir, 'current'));
  try {
    db.insert(catalogSourceKey).values({ itemId: old.id, source: 'demo-alt', externalId: 'new' }).run();
    db.delete(catalogSourceKey).where(eq(catalogSourceKey.externalId, 'old')).run();
    db.insert(catalogSourceKey).values({ itemId: old.id, source: 'demo-alt', externalId: 'old' }).run();
  } finally { await closeDatabase(db); }
  skip = true; outDir = tmp(); await buildPackage(options()); const next = await readCatalogData(join(outDir, 'register-changes'));
  expect(next.mappings.find(m => m.externalId === 'old')?.status).toBe('former'); expect(next.mappings.find(m => m.externalId === 'new')?.status).toBe('active');
});

test('unblocking a local second card mapped to the first card ID reports a conflict instead of exporting the ID twice', async () => {
  const dataDir = tmp(); const workDir = tmp(); let outDir = tmp();
  vi.spyOn(games, 'gameModules').mockReturnValue([{ manifest: moduleFixture.manifest, async *load() { yield setRecord; yield numbered(1); yield numbered(2); } }]);
  const data = await readCatalogData(dataDir);
  data.blocked.push({ game: 'demo-game', keyspace: 'item', source: 'demo-source', externalId: 'card-2', reason: 'test', since: '20261020.1' });
  await writeCatalogData(dataDir, data);
  const options = () => ({ games: ['demo-game'], dataDir, workDir, outDir, fetchImpl: fakeFetch });
  await buildPackage(options()); await applyRegisterChanges({ dataDir, outDir }); await activateGeneration({ workDir });
  const registered = await readCatalogData(dataDir); const first = registered.mappings.find(m => m.externalId === 'card-1')!;
  registered.blocked = []; registered.mappings.push({ ...first, externalId: 'card-2' }); await writeCatalogData(dataDir, registered);
  outDir = tmp(); const result = await buildPackage(options());
  const payload = JSON.parse(await readFile(join(outDir, 'payload.json'), 'utf8')) as { entries: Record<string, PackageEntry[]> };
  expect(payload.entries['demo-game'].map(e => e.id)).toHaveLength(2);
  expect(new Set(payload.entries['demo-game'].map(e => e.id)).size).toBe(2);
  expect(result.report.findings.some(f => f.reason === 'Schlüsselkonflikt')).toBe(true);
});

test('seal refuses a duplicate JSONL ID before writing a signature', async () => {
  vi.spyOn(games, 'gameModules').mockReturnValue([moduleFixture]); const dataDir = tmp(); const workDir = tmp(); const outDir = tmp();
  await buildPackage({ games: ['demo-game'], dataDir, workDir, outDir, fetchImpl: fakeFetch }); await applyRegisterChanges({ dataDir, outDir });
  const file = join(outDir, 'entries/demo-game.jsonl'); const row = (await readFile(file, 'utf8')).trim().split('\n')[1];
  await appendFile(file, row + '\n');
  await expect(sealPackage({ outDir, version: '20261020.1', dataCommit: 'test', signingKeyFile: join(testKeys, '../test.key') })).rejects.toThrow(/Doppelte ID/);
  await expect(readFile(join(outDir, 'package/SHA256SUMS.sig'))).rejects.toThrow(/ENOENT/);
});

test.each(['before', 'after'])('interruption %s the atomic generation switch recovers registered IDs on the next build', async point => {
  let extra = false;
  vi.spyOn(games, 'gameModules').mockReturnValue([{ manifest: moduleFixture.manifest, async *load(ctx) { yield* moduleFixture.load(ctx); if (extra) yield numbered(99); } }]); const dataDir = tmp(); const workDir = tmp(); let outDir = tmp();
  const options = () => ({ games: ['demo-game'], dataDir, workDir, outDir, fetchImpl: fakeFetch });
  await buildPackage(options()); await applyRegisterChanges({ dataDir, outDir }); await activateGeneration({ workDir });
  const previous = await readlink(join(workDir, 'current'));
  extra = true; outDir = tmp(); await buildPackage(options()); await applyRegisterChanges({ dataDir, outDir });
  const registered = await readCatalogData(dataDir); const ids = registered.registry.map(r => r.id);
  const fs = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');
  await vi.mocked(rename).withImplementation(async (from, to) => {
    if (String(to) !== join(workDir, 'current')) return fs.rename(from, to);
    if (point === 'after') await fs.rename(from, to);
    throw new Error('simulated process interruption');
  }, async () => { await expect(activateGeneration({ workDir })).rejects.toThrow(/interruption/); });
  expect(await readlink(join(workDir, 'current')) === previous).toBe(point === 'before');
  outDir = tmp(); const recovered = await buildPackage(options()); await applyRegisterChanges({ dataDir, outDir }); await activateGeneration({ workDir });
  expect(recovered.status.registerChanged).toBe(false); expect((await readCatalogData(dataDir)).registry.map(r => r.id)).toEqual(ids);
  const db = await openDatabase(join(workDir, 'current'));
  try { expect(db.select().from(catalogItem).all().map(r => r.id).sort()).toEqual(registered.registry.filter(r => r.kind === 'card').map(r => r.id).sort()); } finally { await closeDatabase(db); }
});

test('a wrong K to A mapping is revoked and K to B survives builder, seal and package verification', async () => {
  vi.spyOn(games, 'gameModules').mockReturnValue([{ manifest: moduleFixture.manifest, async *load() { yield setRecord; yield numbered(1); } }]); const dataDir = tmp(); const workDir = tmp(); let outDir = tmp();
  const options = () => ({ games: ['demo-game'], dataDir, workDir, outDir, fetchImpl: fakeFetch });
  await buildPackage(options()); await applyRegisterChanges({ dataDir, outDir }); await activateGeneration({ workDir });
  const data = await readCatalogData(dataDir); const a = data.mappings.find(m => m.externalId === 'card-1')!;
  execFileSync('git', ['init', '-q', dataDir]); execFileSync('git', ['-C', dataDir, 'add', '.']);
  execFileSync('git', ['-C', dataDir, '-c', 'core.hooksPath=/dev/null', '-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '-qm', 'wrong mapping baseline']);
  const b = '01K80000000000000000000999'; data.registry.push({ id: b, game: 'demo-game', kind: 'card', createdAt: 'now' });
  const wrongId = a.id;
  a.id = b; a.since = '20261020.2'; await writeCatalogData(dataDir, data);
  await expect(checkCatalogData(dataDir, 'HEAD')).rejects.toThrow(/ohne Widerruf/);
  data.revocations.push({ game: 'demo-game', keyspace: 'item', source: a.source, externalId: a.externalId, wrongId, reason: 'wrong mapping', since: '20261020.2' });
  await writeCatalogData(dataDir, data); await checkCatalogData(dataDir, 'HEAD');
  // Rebuild solely from the durable register, as after loss of the work database.
  await rm(workDir, { recursive: true }); outDir = tmp(); await buildPackage(options()); await applyRegisterChanges({ dataDir, outDir });
  await sealPackage({ outDir, version: '20261020.2', dataCommit: 'test', signingKeyFile: join(testKeys, '../test.key') });
  const verified = await verifyPackage(join(outDir, 'package'), testKeys); await verified.cleanup();
  const payload = JSON.parse(await readFile(join(outDir, 'payload.json'), 'utf8'));
  expect(payload.entries['demo-game'].find((e: PackageEntry) => e.id === b)?.keys).toContainEqual({ source: a.source, externalId: a.externalId, status: 'active' });
  expect(payload.revocations).toContainEqual({ keyspace: 'item', source: a.source, externalId: a.externalId, wrongId: data.revocations[0].wrongId });
});

test('probe: a builder-written blocked key makes catalog:check after apply-register fail and prevents push', async () => {
  vi.spyOn(games, 'gameModules').mockReturnValue([moduleFixture]); const dataDir = tmp(); const workDir = tmp(); const outDir = tmp();
  const data = await readCatalogData(dataDir); data.blocked.push({ game: 'demo-game', keyspace: 'item', source: 'demo-source', externalId: 'forbidden', reason: 'test', since: '20261020.1' });
  await writeCatalogData(dataDir, data); execFileSync('git', ['init', '-q', dataDir]); execFileSync('git', ['-C', dataDir, 'add', '.']);
  execFileSync('git', ['-C', dataDir, '-c', 'core.hooksPath=/dev/null', '-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '-qm', 'baseline']);
  await buildPackage({ games: ['demo-game'], dataDir, workDir, outDir, fetchImpl: fakeFetch }); await applyRegisterChanges({ dataDir, outDir });
  // Deliberate writer defect: inject the forbidden mapping into the applied result.
  const applied = await readCatalogData(dataDir); const card = applied.mappings.find(m => m.keyspace === 'item' && m.source === 'demo-source')!;
  applied.mappings.push({ ...card, externalId: 'forbidden' }); await writeCatalogData(dataDir, applied);
  const push = vi.fn();
  await expect((async () => { await checkCatalogData(dataDir, 'HEAD'); push(); })()).rejects.toThrow(/gesperrt/);
  expect(push).not.toHaveBeenCalled();
});

test('build report counts records that remain unavailable after all retries', async () => {
  vi.spyOn(games, 'gameModules').mockReturnValue([pokemon]);
  const create = fetcher.createSourceFetcher;
  vi.spyOn(fetcher, 'createSourceFetcher').mockImplementation(opts => create({ ...opts, retryDelaysMs: [0, 0, 0, 0] }));
  const responses = pokemonResponses as Record<string, unknown>;
  const result = await buildPackage({ games: ['pokemon'], dataDir: tmp(), workDir: tmp(), outDir: tmp(), fetchImpl: async input => {
    const url = String(input);
    if (url.endsWith('/cards/base1-2')) return new Response(null, { status: 503 });
    if (!(url in responses)) throw new Error(`Unexpected URL: ${url}`);
    return Response.json(responses[url]);
  } });
  expect(result.report).toMatchObject({ skipped: { unavailable: 1 }, unavailableRecords: [{ game: 'pokemon', source: 'tcgdex', externalId: 'base1-2', reason: 'server' }] });
});

test('staged builds sync only selected games but export earlier games with unchanged IDs', async () => {
  const firstModule = fixtureModule(pokemon, pokemonResponses); const secondModule = fixtureModule(magic, magicData());
  const pokemonLoad = vi.fn(firstModule.load); const magicLoad = vi.fn(secondModule.load);
  vi.spyOn(games, 'gameModules').mockReturnValue([{ ...firstModule, load: pokemonLoad }, { ...secondModule, load: magicLoad }]);
  const dataDir = tmp(); const workDir = tmp(); const firstOut = tmp(); const secondOut = tmp();
  await buildPackage({ games: ['pokemon'], dataDir, workDir, outDir: firstOut, fetchImpl: fakeFetch });
  const first = JSON.parse(await readFile(join(firstOut, 'payload.json'), 'utf8')) as { entries: Record<string, PackageEntry[]> };
  expect(Object.keys(first.entries)).toEqual(['pokemon']);
  await applyRegisterChanges({ dataDir, outDir: firstOut }); await activateGeneration({ workDir, dataDir });
  await sealPackage({ outDir: firstOut, version: '20261020.1', dataCommit: 'stage-1', signingKeyFile: join(testKeys, '../test.key') });
  await buildPackage({ games: ['magic'], dataDir, workDir, outDir: secondOut, publishedDir: join(firstOut, 'package'), fetchImpl: fakeFetch });
  const second = JSON.parse(await readFile(join(secondOut, 'payload.json'), 'utf8')) as { entries: Record<string, PackageEntry[]>; directory: { id: string; status: string }[] };
  expect(second.entries.pokemon).toEqual(first.entries.pokemon);
  expect(second.entries.magic.length).toBeGreaterThan(0);
  expect(second.directory.filter(row => first.entries.pokemon.some(entry => entry.id === row.id)).every(row => row.status === 'active')).toBe(true);
  expect(pokemonLoad).toHaveBeenCalledTimes(1); expect(magicLoad).toHaveBeenCalledTimes(1);
  await applyRegisterChanges({ dataDir, outDir: secondOut }); await activateGeneration({ workDir, dataDir });
  await sealPackage({ outDir: secondOut, version: '20261020.2', dataCommit: 'stage-2', signingKeyFile: join(testKeys, '../test.key') });
  const verified = await verifyPackage(join(secondOut, 'package'), testKeys);
  try { expect(Object.keys(verified.manifest.games).sort()).toEqual(['magic', 'pokemon']); } finally { await verified.cleanup(); }
});


test('a deadline finishes export, report and sealing with attained records and open sets', async () => {
  let time = 0;
  const fixtures = pokemonResponses as Record<string, unknown>;
  const dataDir = tmp(); const workDir = tmp(); const firstOut = tmp(); const outDir = tmp();
  vi.spyOn(games, 'gameModules').mockReturnValue([fixtureModule(pokemon, pokemonResponses)]);
  await buildPackage({ games: ['pokemon'], dataDir, workDir, outDir: firstOut, fetchImpl: fakeFetch });
  await applyRegisterChanges({ dataDir, outDir: firstOut }); await activateGeneration({ workDir, dataDir });
  vi.mocked(games.gameModules).mockReturnValue([pokemon]);
  const result = await buildPackage({ games: ['pokemon'], dataDir, workDir, outDir, deadlineMinutes: 1, now: () => time, sleep: async ms => { time += ms; }, fetchImpl: async input => {
    const url = String(input);
    if (url.endsWith('/cards/base1-2')) time = 60_000;
    return Response.json(url.endsWith('/cards/base1-1') ? { ...(fixtures[url] as object), name: 'Attained before deadline' } : fixtures[url]);
  } });
  expect(result.report.budget).toMatchObject({ stops: [{ kind: 'deadline', reason: 'abgebrochen wegen Budget' }], openSets: expect.arrayContaining([{ game: 'pokemon', source: 'tcgdex', externalId: 'base1' }, { game: 'pokemon', source: 'tcgdex', externalId: 'base4' }]) });
  expect(JSON.parse(await readFile(join(outDir, 'report.json'), 'utf8')).budget).toEqual(result.report.budget);
  const payload = JSON.parse(await readFile(join(outDir, 'payload.json'), 'utf8'));
  expect(payload.entries.pokemon.some((r: PackageEntry) => r.kind === 'card' && r.fields.nameEn?.value === 'Attained before deadline')).toBe(true);
  await applyRegisterChanges({ dataDir, outDir }); await activateGeneration({ workDir, dataDir });
  await sealPackage({ outDir, version: result.version, dataCommit: 'budget', signingKeyFile: join(testKeys, '../test.key') });
  const verified = await verifyPackage(join(outDir, 'package'), testKeys); await verified.cleanup();
});

test('build rejects an export missing a previously published game before writing register or payload', async () => {
  vi.spyOn(games, 'gameModules').mockReturnValue([fixtureModule(pokemon, pokemonResponses), fixtureModule(magic, magicData())]);
  const dataDir = tmp(); const firstOut = tmp();
  await buildPackage({ games: ['pokemon'], dataDir, workDir: tmp(), outDir: firstOut, fetchImpl: fakeFetch });
  await applyRegisterChanges({ dataDir, outDir: firstOut });
  await sealPackage({ outDir: firstOut, version: '20261020.1', dataCommit: 'published', signingKeyFile: join(testKeys, '../test.key') });
  const outDir = tmp(); const workDir = tmp();
  await expect(buildPackage({ games: ['magic'], dataDir, workDir, outDir, publishedDir: join(firstOut, 'package'), fetchImpl: fakeFetch })).rejects.toThrow(/Veröffentlichtes Spiel fehlt im Export: pokemon/);
  await expect(readFile(join(outDir, 'payload.json'))).rejects.toThrow();
  await expect(readFile(join(outDir, 'report.json'))).rejects.toThrow();
  await expect(readFile(join(workDir, 'pending.json'))).rejects.toThrow();
});

test('ambiguous secondary keys are reported without a red build and remain unique through seal, verify and import', async () => {
  const fixtureGame: GameModule = { manifest: moduleFixture.manifest, async *load() {
    yield setRecord; yield card(); yield card({ number: '2', sourceKeys: [{ source: 'demo-source', externalId: 'second' }, { source: 'cardmarket', externalId: '100' }] });
  } };
  vi.spyOn(games, 'gameModules').mockReturnValue([fixtureGame]);
  const dataDir = tmp(); const workDir = tmp(); const outDir = tmp();
  const result = await buildPackage({ games: ['demo-game'], dataDir, workDir, outDir, fetchImpl: fakeFetch });
  expect(result.status.newFindings).toBe(false);
  expect(result.report).toMatchObject({ ambiguousKeys: 1, findings: [{ reason: 'Schlüssel mehrdeutig', game: 'demo-game', source: 'cardmarket', externalId: '100', ownerId: expect.any(String), itemId: expect.any(String) }] });
  const payload = JSON.parse(await readFile(join(outDir, 'payload.json'), 'utf8')) as { entries: Record<string, PackageEntry[]> };
  const cards = payload.entries['demo-game'].filter(e => e.kind === 'card'); expect(cards).toHaveLength(2);
  expect(cards.flatMap(c => c.keys).filter(k => k.source === 'cardmarket' && k.externalId === '100')).toHaveLength(1);
  expect(cards.flatMap(c => c.priceKeys)).toHaveLength(1);
  await applyRegisterChanges({ dataDir, outDir }); await checkCatalogData(dataDir);
  await activateGeneration({ workDir, dataDir });
  await sealPackage({ outDir, version: '20261021.1', dataCommit: 'test', signingKeyFile: join(testKeys, '../test.key') });
  const verified = await verifyPackage(join(outDir, 'package'), testKeys); await verified.cleanup();
  const db = await catalogDb(tmp(), cleanup);
  await importPackage(db, join(outDir, 'package'), { games: ['demo-game'], keysDir: testKeys, signal: new AbortController().signal });
  expect(db.select().from(catalogItem).all()).toHaveLength(2);
  expect(db.select().from(catalogPriceKey).all()).toHaveLength(1);
});

test('an occupied primary key remains a conflict that makes newFindings true', async () => {
  vi.spyOn(games, 'gameModules').mockReturnValue([{ manifest: moduleFixture.manifest, async *load() {
    yield setRecord; yield card(); yield numbered(2);
    yield card({ number: '3', sourceKeys: [{ source: 'demo-source', externalId: 'card' }, { source: 'demo-source', externalId: 'card-2' }], priceKeys: [] });
  } }]);
  const result = await buildPackage({ games: ['demo-game'], dataDir: tmp(), workDir: tmp(), outDir: tmp(), fetchImpl: fakeFetch });
  expect(result.status.newFindings).toBe(true);
  expect(result.report.findings).toMatchObject([{ reason: 'Zuordnung belegt' }]);
  expect(result.report.ambiguousKeys).toBe(0);
});

test('streamed content hash matches the canonical payload, including the license', async () => {
  vi.spyOn(games, 'gameModules').mockReturnValue([moduleFixture]); const outDir = tmp();
  const built = await buildPackage({ games: ['demo-game'], dataDir: tmp(), workDir: tmp(), outDir, fetchImpl: fakeFetch });
  const payload = JSON.parse(await readFile(join(outDir, 'payload.json'), 'utf8'));
  expect(built.contentHash).toBe(canonicalHash({ ...payload, license: await readFile('catalog/LICENSE-DATA.md', 'utf8') }));
});

test('reconciliation phase includes loader work outside network fetches and SQL batches', async () => {
  vi.spyOn(games, 'gameModules').mockReturnValue([{ ...moduleFixture, async *load() { await new Promise(done => setTimeout(done, 20)); yield setRecord; } }]);
  const result = await buildPackage({ games: ['demo-game'], dataDir: tmp(), workDir: tmp(), outDir: tmp(), fetchImpl: fakeFetch });
  expect(result.report.phases.reconcileMs).toBeGreaterThanOrEqual(20);
  expect(result.report.phases.fetchMs).toBe(0);
});

test('apply-register applies alias in build instance; sealed export has no oldId and signs aliases', async () => {
  vi.spyOn(games, 'gameModules').mockReturnValue([moduleFixture]);
  const dataDir = tmp(); const workDir = tmp(); let outDir = tmp();
  const options = () => ({ games: ['demo-game'], dataDir, workDir, outDir, fetchImpl: fakeFetch });
  await buildPackage(options()); await applyRegisterChanges({ dataDir, outDir }); await activateGeneration({ workDir });
  const data = await readCatalogData(dataDir); const oldId = data.registry.find(r => r.kind === 'card')!.id;
  const newId = '01K80000000000000000000999';
  const db = await openDatabase(join(workDir, 'current'));
  try {
    const old = db.select().from(catalogItem).where(eq(catalogItem.id, oldId)).get()!;
    db.insert(catalogItem).values({ ...old, id: newId, number: '2', numberKey: '2' }).run();
  } finally { await closeDatabase(db); }
  data.registry.push({ id: newId, game: 'demo-game', kind: 'card', createdAt: 'now' });
  data.aliases = [{ oldId, newId, game: 'demo-game', reason: 'Synthetic duplicate', createdAt: '2026-10-22T12:00:00.000Z' }];
  data.mappings.filter(m => m.id === oldId).forEach(m => { m.id = newId; });
  await writeCatalogData(dataDir, data); outDir = tmp();
  const built = await buildPackage(options()); await applyRegisterChanges({ dataDir, outDir });
  const pending = JSON.parse(await readFile(join(workDir, 'pending.json'), 'utf8'));
  const pendingDb = await openDatabase(join(workDir, pending.generation));
  try {
    expect(pendingDb.select().from(catalogItem).where(eq(catalogItem.id, oldId)).get()?.status).toBe('retired');
    expect(pendingDb.select().from(catalogSourceKey).where(eq(catalogSourceKey.itemId, oldId)).all()).toEqual([]);
  } finally { await closeDatabase(pendingDb); }
  await sealPackage({ outDir, version: built.version, dataCommit: 'synthetic', signingKeyFile: 'tests/fixtures/catalog-keys/test.key' });
  const checked = await verifyPackage(join(outDir, 'package'), testKeys);
  try {
    expect(checked.aliases).toMatchObject([{ oldId, newId }]);
    expect(checked.ids.get(oldId)?.status).toBe('withheld');
    expect(await readFile(join(outDir, 'entries/demo-game.jsonl'), 'utf8')).not.toContain(oldId);
    expect(JSON.parse(await readFile(join(outDir, 'package/index.json'), 'utf8')).files).toContain('aliases.jsonl.gz');
    const payload = JSON.parse(await readFile(join(outDir, 'payload.json'), 'utf8'));
    const license = await readFile('catalog/LICENSE-DATA.md', 'utf8');
    expect(canonicalHash({ ...payload, license })).toBe(built.contentHash);
  } finally { await checked.cleanup(); }
  const rebuilt = await buildPackage({ ...options(), workDir: tmp(), outDir: tmp() });
  expect(rebuilt.contentHash).toBe(built.contentHash);
});

test.each(['revocation', 'keys:one conflict'])('alias build continues after %s and produces a verifiable package', async kind => {
  vi.spyOn(games, 'gameModules').mockReturnValue([moduleFixture]);
  const dataDir = tmp(); const workDir = tmp(); let outDir = tmp();
  const options = () => ({ games: ['demo-game'], dataDir, workDir, outDir, fetchImpl: fakeFetch });
  await buildPackage(options()); await applyRegisterChanges({ dataDir, outDir }); await activateGeneration({ workDir });
  const data = await readCatalogData(dataDir); const oldId = data.registry.find(r => r.kind === 'card')!.id;
  const newId = '01K80000000000000000000999';
  const db = await openDatabase(join(workDir, 'current'));
  try {
    const old = db.select().from(catalogItem).where(eq(catalogItem.id, oldId)).get()!;
    db.insert(catalogItem).values({ ...old, id: newId, number: '2', numberKey: '2' }).run();
    if (kind === 'keys:one conflict') for (const [itemId, externalId] of [[oldId, 'old'], [newId, 'new']]) db.insert(catalogSourceKey).values({ itemId, source: 'demo-alt', externalId }).run();
  } finally { await closeDatabase(db); }
  data.registry.push({ id: newId, game: 'demo-game', kind: 'card', createdAt: 'now' });
  data.aliases = [{ oldId, newId, game: 'demo-game', reason: 'Synthetic duplicate', createdAt: '2026-10-22T12:00:00.000Z' }];
  data.mappings.filter(m => m.id === oldId).forEach(m => { m.id = newId; });
  if (kind === 'revocation') data.revocations.push({ game: 'demo-game', keyspace: 'item', source: 'demo-source', externalId: 'revoked', wrongId: newId, reason: 'Synthetic wrong key', since: '20261022.2' });
  await writeCatalogData(dataDir, data); outDir = tmp();
  const built = await buildPackage(options());
  if (kind === 'keys:one conflict') {
    expect(built.status.newFindings).toBe(true);
    expect(built.report.findings).toContainEqual(expect.objectContaining({ reason: 'Alias-Konflikt', game: 'demo-game', ownerId: oldId, itemId: newId }));
  }
  await applyRegisterChanges({ dataDir, outDir });
  await sealPackage({ outDir, version: built.version, dataCommit: 'synthetic', signingKeyFile: join(testKeys, '../test.key') });
  const checked = await verifyPackage(join(outDir, 'package'), testKeys); await checked.cleanup();
});

test('seal reads the register from dataDir when the build ran under another path (seal job without container)', async () => {
  vi.spyOn(games, 'gameModules').mockReturnValue([moduleFixture]);
  const buildData = tmp(); const workDir = tmp(); const outDir = tmp(); const key = join(testKeys, '../test.key');
  await buildPackage({ games: ['demo-game'], dataDir: buildData, workDir, outDir, fetchImpl: fakeFetch });
  await applyRegisterChanges({ dataDir: buildData, outDir });
  // Der Seal-Job sieht den Container-Pfad aus build.json nicht; er hat einen eigenen Checkout desselben Commits.
  const sealData = join(tmp(), 'data'); await cp(buildData, sealData, { recursive: true }); await rm(buildData, { recursive: true });
  const stale = join(tmp(), 'data'); await cp(sealData, stale, { recursive: true }); await writeFile(join(stale, 'registry', 'demo-game.jsonl'), '');
  await expect(sealPackage({ outDir, version: '20261031.1', dataCommit: 'test', signingKeyFile: key, dataDir: stale })).rejects.toThrow(/Register/);
  await sealPackage({ outDir, version: '20261031.1', dataCommit: 'test', signingKeyFile: key, dataDir: sealData });
  const verified = await verifyPackage(join(outDir, 'package'), testKeys); await verified.cleanup();
  expect(verified.manifest.version).toBe('20261031.1');
});

test('a later run that replaced the handover cannot be sealed under the identity of the earlier run', async () => {
  // Ablauf aus dem Gegenlesen M6 R5: A baut und scheitert vor der Veröffentlichung, B ersetzt die Übergabe mit
  // anderen Quellenfeldern und gleichem Register, dann wird Seal A wiederholt.
  let cardName = 'Demo Card';
  vi.spyOn(games, 'gameModules').mockReturnValue([{ manifest: moduleFixture.manifest, async *load(ctx) { for await (const row of moduleFixture.load(ctx)) yield row.type === 'card' ? { ...row, nameEn: cardName } : row; } }]);
  const dataDir = tmp(); const workDir = tmp(); const handover = tmp(); const key = join(testKeys, '../test.key');
  const git = (...args: string[]) => execFileSync('git', ['-C', dataDir, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], { encoding: 'utf8' }).trim();
  git('init', '-q');
  const a = await buildPackage({ games: ['demo-game'], dataDir, workDir, outDir: handover, fetchImpl: fakeFetch, buildId: '100-1' });
  await applyRegisterChanges({ dataDir, outDir: handover }); git('add', '-A'); git('commit', '-qm', 'register'); const commitA = git('rev-parse', 'HEAD');
  cardName = 'Changed Card';
  const b = await buildPackage({ games: ['demo-game'], dataDir, workDir, outDir: handover, fetchImpl: fakeFetch, buildId: '101-1' });
  await applyRegisterChanges({ dataDir, outDir: handover });
  expect(git('status', '--porcelain')).toBe(''); expect(b.version).toBe(a.version); expect(b.contentHash).not.toBe(a.contentHash);
  const sealA = { outDir: handover, version: a.version, dataCommit: commitA, signingKeyFile: key, dataDir };
  await expect(sealPackage({ ...sealA, expect: { buildId: '100-1', contentHash: a.contentHash } })).rejects.toThrow(/Bau-Identität/);
  await expect(sealPackage({ ...sealA, expect: { buildId: '101-1', contentHash: a.contentHash } })).rejects.toThrow(/contentHash/);
  await expect(sealPackage({ ...sealA, dataCommit: 'f'.repeat(40), expect: { buildId: '101-1', contentHash: b.contentHash } })).rejects.toThrow(/Daten-Commit/);
  await expect(readFile(join(handover, 'package', 'SHA256SUMS.sig'))).rejects.toThrow(/ENOENT/);
  // Mit seiner eigenen Identität lässt sich B versiegeln.
  await sealPackage({ ...sealA, expect: { buildId: '101-1', contentHash: b.contentHash } });
  const verified = await verifyPackage(join(handover, 'package'), testKeys); await verified.cleanup();
  expect(verified.manifest).toMatchObject({ contentHash: b.contentHash, dataCommit: commitA });
});


test.each(['pokemon', 'magic', 'lorcana'])('%s: catalog TCGplayer IDs survive the signed package as price keys without price values', async gameId => {
  const sealedProducts = (pokemonResponses as Record<string, {products?: {idProduct:number;categoryName:string}[]}> )['https://downloads.s3.cardmarket.com/productCatalog/productList/products_nonsingles_6.json'].products!;
  const cm = Number(sealedProducts.find(p => pokemon.manifest.sealedCategories.map[p.categoryName])!.idProduct);
  const gameModule = gameId === 'pokemon' ? pokemonWithSealedMapping(new Map([[cm,{cm,tcgplayer:990001,via:'both',pptRows:[7]}]])) : gameId === 'magic' ? magic : lorcana;
  const data: Record<string, unknown> = structuredClone(gameId === 'pokemon' ? pokemonResponses : gameId === 'magic' ? magicData() : lorcanaData());
  // IDs are synthetic; existing loader tests cover per-variant and etched mapping in detail.
  let productId = 900000;
  for (const [url, value] of Object.entries(data)) {
    const row = value as { thirdParty?: Record<string, unknown>; cards?: { externalLinks?: Record<string, unknown> }[]; data?: { cards?: { side?: string; identifiers?: Record<string, unknown> }[] } };
    if (gameId === 'pokemon' && url.includes('/en/cards/')) row.thirdParty = { ...row.thirdParty, tcgplayer: ++productId };
    if (gameId === 'lorcana' && url.includes('/en/') && row.cards?.[0]) row.cards[0].externalLinks = { ...row.cards[0].externalLinks, tcgPlayerId: ++productId };
    if (gameId === 'magic') for (const card of row.data?.cards ?? []) if (!card.side || card.side === 'a') card.identifiers = { ...card.identifiers, tcgplayerProductId: String(++productId) };
  }
  vi.spyOn(games, 'gameModules').mockReturnValue([fixtureModule(gameModule, data)]);
  const dataDir = tmp(); const outDir = tmp();
  await buildPackage({ games: [gameId], dataDir, workDir: tmp(), outDir, fetchImpl: fakeFetch });
  const payload = JSON.parse(await readFile(join(outDir, 'payload.json'), 'utf8')) as { entries: Record<string, PackageEntry[]> };
  const keys = payload.entries[gameId].flatMap(e => e.priceKeys).filter(k => k.source === 'tcgcsv');
  expect(keys.length).toBeGreaterThan(0);
  if (gameId === 'pokemon') expect(payload.entries[gameId].filter(e => e.kind === 'sealed').flatMap(e => e.priceKeys)).toContainEqual({variant:'',source:'tcgcsv',field:'marketPrice',externalId:'990001:Normal'});
  expect(keys.every(k => /^9\d+:/.test(k.externalId) && k.field === 'marketPrice' && !('value' in k) && !('valueMinor' in k))).toBe(true);
  await applyRegisterChanges({ dataDir, outDir });
  await sealPackage({ outDir, version: '20261114.1', dataCommit: 'test', signingKeyFile: join(testKeys, '../test.key') });
  const verified = await verifyPackage(join(outDir, 'package'), testKeys); await verified.cleanup();
  const local = await catalogDb(tmp(), cleanup);
  local.insert(catalogGame).values({ id: gameId, kind: 'full', enabled: true, updatedAt: 'now' }).run();
  if (gameId === 'lorcana') {
    const rows: CatalogRecord[] = []; for await (const row of gameModule.load(moduleContext(data).ctx)) rows.push(row);
    applyBatch(local, createApplyRun(gameModule, { now: new Date() }), rows); local.delete(catalogPriceKey).run();
  }
  if (gameId === 'pokemon') vi.spyOn(games,'gameModules').mockReturnValue([{...gameModule,manifest:{...gameModule.manifest,sealedPriceKeys:gameModule.manifest.sealedPriceKeys.filter(k => k.source !== 'tcgcsv')}}]);
  await importPackage(local, join(outDir, 'package'), { games: [gameId], keysDir: testKeys, signal: new AbortController().signal });
  if (gameId === 'pokemon') expect(local.select().from(catalogPriceKey).all()).toContainEqual(expect.objectContaining({variant:'',source:'tcgcsv',externalId:'990001:Normal'}));
  expect([...priceScope(local, gameId, 'tcgcsv', 'pro')].length).toBeGreaterThan(0);
});

test('Yu-Gi-Oh keeps Cardmarket products separate when a supplemental print key is shared',async()=>{
 const data={
 'https://db.ygoprodeck.com/api/v7/cardinfo.php':{data:[{id:1,name:'Synthetic Card',card_sets:[{set_name:'Synthetic Set',set_code:'S-001',set_rarity:'Common',set_rarity_code:'(R)'}],card_images:[]}]},
 'https://db.ygoprodeck.com/api/v7/cardsets.php':[],
 'https://downloads.s3.cardmarket.com/productCatalog/productList/products_singles_3.json':{products:[{idProduct:1,idExpansion:100,name:'Synthetic Card'},{idProduct:2,idExpansion:101,name:'Synthetic Card'}]},
 'https://downloads.s3.cardmarket.com/productCatalog/productList/products_nonsingles_3.json':{products:[]},
 };
 const fixtureGame=fixtureModule(createYugioh({mappings:new Map(),expansions:new Map(['100','101'].map(id=>[id,{name:'Synthetic Set',setName:'Synthetic Set',prefix:'S',via:'price'}]))}),data);vi.spyOn(games,'gameModules').mockReturnValue([fixtureGame]);
 const outDir=tmp();await buildPackage({games:['yugioh'],dataDir:tmp(),workDir:tmp(),outDir,fetchImpl:fakeFetch});
 const payload=JSON.parse(await readFile(join(outDir,'payload.json'),'utf8')) as {entries:Record<string,PackageEntry[]>};
 const cards=payload.entries.yugioh.filter(e=>e.kind==='card');expect(cards).toHaveLength(2);expect(new Set(cards.map(c=>c.id)).size).toBe(2);
 expect(cards.flatMap(c=>c.keys).filter(k=>k.source==='cardmarket').map(k=>k.externalId).sort()).toEqual(['1','2']);
 expect(cards.flatMap(c=>c.keys).filter(k=>k.source==='ygoprodeck')).toHaveLength(0);
});
