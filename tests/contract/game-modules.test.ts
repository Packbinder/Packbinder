import { modules } from '../../modules/games';
import { expect, test } from 'vitest';
import { checkContract } from './check-contract';
import { checkModule } from '../../scripts/module-check';
import { fullModule, fixtureContext } from './fixtures/ok-full';
import { sealedModule } from './fixtures/ok-sealed';
import { brokenModule } from './fixtures/broken';
import { canonicalHash, catalogRecordSchema } from '../../src/core/catalog/records';
import { gameManifestSchema } from '../../src/core/modules/game-manifest';
import { importContractErrors } from '../../src/core/exchange/csv-profiles';
test('full and sealed-only contracts pass; broken module reports all violations', async () => {
  expect(await checkContract(fullModule, fixtureContext())).toEqual([]);
  expect(await checkContract(sealedModule, fixtureContext())).toEqual([]);
  const errors = await checkContract(brokenModule, fixtureContext());
  expect(errors).toContain('set missing');
  for (const error of ['manifest', 'variant', 'origin', 'record', 'card']) expect(errors.some(e => e.includes(error))).toBe(true);
});
test('record validation rejects forbidden and unexpected fields; hash ignores key ordering', () => {
  const a = { type: 'card', setKey: { source: 'demo-source', externalId: 'set' }, number: '1', nameEn: 'Card', variants: ['plain'], sourceKeys: [{ source: 'z', externalId: '2' }, { source: 'a', externalId: '1' }], priceKeys: [], origin: { nameEn: 'a', number: 'z' } };
  expect(canonicalHash(a)).toBe(canonicalHash({ ...a, sourceKeys: [...a.sourceKeys].reverse(), origin: { number: 'z', nameEn: 'a' } }));
  expect(catalogRecordSchema.safeParse({ ...a, image: 'forbidden' }).success).toBe(false);
});
test('sealed-only manifest cannot declare card variants', async () => {
  const invalid = { ...sealedModule, manifest: { ...sealedModule.manifest, variants: fullModule.manifest.variants, priceKeys: fullModule.manifest.priceKeys } };
  expect((await checkContract(invalid, fixtureContext())).some(e => e.includes('manifest'))).toBe(true);
});

test.each(modules)('$manifest.id declares probe lists in the module contract', game => {
  expect(game.probeList).toBeDefined();
  const lists = Array.isArray(game.probeList) ? game.probeList : [game.probeList];
  expect(lists.length).toBeGreaterThan(0);
  for (const list of lists) {
    expect(list?.url).toMatch(/^https:\/\//);
    expect(list?.schema.safeParse).toBeTypeOf('function');
  }
});

// TCG-1: Nachladen je Spiel im Manifest, nach oben begrenzt (ein Lauf blockiert sonst die gemeinsame Worker-Queue).
test('details upgrades per run are an optional whole number from 1 to 100; Magic loads 100, the others stay at the default', () => {
  const magic = modules.find(m => m.manifest.id === 'magic')!.manifest;
  const base = { ...magic, detailsUpgradePerRun: undefined };
  expect(gameManifestSchema.safeParse(base).success).toBe(true);
  for (const ok of [1, 100]) expect(gameManifestSchema.safeParse({ ...base, detailsUpgradePerRun: ok }).success).toBe(true);
  for (const bad of [0, 101, 1.5, '100']) expect(gameManifestSchema.safeParse({ ...base, detailsUpgradePerRun: bad }).success).toBe(false);
  expect(magic.detailsUpgradePerRun).toBe(100);
  expect(modules.filter(m => m.manifest.id !== 'magic').every(m => m.manifest.detailsUpgradePerRun === undefined)).toBe(true);
});

// Spec Fremd-Import §2: `imports` ist optional; ein Profil mit `only` gehört höchstens einem Modul.
test('import profiles: at most one module owns a profile with only; modules without imports are fine', () => {
  expect(importContractErrors(modules)).toEqual([]);
  expect(importContractErrors([fullModule, sealedModule])).toEqual([]);
  const owner = (id: string) => ({ ...fullModule, manifest: { ...fullModule.manifest, id }, imports: { manabox: { only: true } } });
  expect(importContractErrors([owner('invented-a'), fullModule])).toEqual([]);
  expect(importContractErrors([owner('invented-a'), owner('invented-b')])).toEqual(['imports.manabox.only: invented-a, invented-b']);
  expect(modules.filter(m => m.imports?.manabox?.only).map(m => m.manifest.id)).toEqual(['magic']);
});

// TCG-39: `module:check` prints the path of each issue, so every rule names the field it rejects.
const full = fullModule.manifest; const sealed = sealedModule.manifest; const plain = full.variants[0]; const reference = full.priceReferences[0];
const trend = { source: 'cardmarket', field: 'trend' };
const withPlain = (index: number, rule: { source: string; field: string }) => ({ ...full, priceKeys: { ...full.priceKeys, plain: full.priceKeys.plain.map((old, i) => i === index ? rule : old) } });
const withReference = (change: Partial<typeof reference>) => ({ ...full, priceReferences: [{ ...reference, ...change }] });
test.each<{ change: string; manifest: unknown; path: (string | number)[]; message: string; others?: boolean }>([
  { change: 'unknown source', manifest: { ...sealed, sources: { ...sealed.sources, 'unknown-source': {} } }, path: ['sources', 'unknown-source'], message: 'invalid sources / primarySource' },
  { change: 'reserved source', manifest: { ...sealed, sources: { ...sealed.sources, packbinder: {} } }, path: ['sources', 'packbinder'], message: 'invalid sources / primarySource' },
  { change: 'primarySource not in sources', manifest: { ...sealed, primarySource: 'demo-source' }, path: ['primarySource'], message: 'invalid sources / primarySource' },
  { change: 'category source not in sources', manifest: { ...sealed, sealedCategories: { ...sealed.sealedCategories, source: 'demo-source' } }, path: ['sealedCategories', 'source'], message: 'invalid category source' },
  { change: 'sealed with a variant', manifest: { ...sealed, variants: [plain] }, path: ['variants'], message: 'sealed has no card variants or price keys', others: true },
  { change: 'sealed with price keys only', manifest: { ...sealed, priceKeys: { plain: [trend] } }, path: ['priceKeys'], message: 'sealed has no card variants or price keys', others: true },
  { change: 'full without variants', manifest: { ...full, variants: [], priceKeys: {} }, path: ['variants'], message: 'full needs variants' },
  { change: 'variant twice', manifest: { ...full, variants: [plain, ...full.variants] }, path: ['variants', 1, 'id'], message: 'duplicate variant' },
  { change: 'variant without price rule', manifest: { ...full, priceKeys: { plain: full.priceKeys.plain } }, path: ['priceKeys', 'reverse'], message: 'price keys required per variant' },
  { change: 'price rule without variant', manifest: { ...full, priceKeys: { ...full.priceKeys, extra: [trend] } }, path: ['priceKeys', 'extra'], message: 'price keys required per variant' },
  { change: 'sealed price rule twice', manifest: { ...sealed, sealedPriceKeys: [trend, trend] }, path: ['sealedPriceKeys', 1], message: 'duplicate price key' },
  { change: 'variant price rule twice', manifest: withPlain(1, trend), path: ['priceKeys', 'plain', 1], message: 'duplicate price key' },
  { change: 'unknown price field', manifest: withPlain(0, { source: 'cardmarket', field: 'missing' }), path: ['priceKeys', 'plain', 0, 'field'], message: 'invalid price source / field' },
  { change: 'unknown price source', manifest: { ...sealed, sealedPriceKeys: [{ source: 'unknown-source', field: 'trend' }] }, path: ['sealedPriceKeys', 0, 'source'], message: 'invalid price source / field' },
  { change: 'price source not in sources', manifest: { ...sealed, sealedPriceKeys: [{ source: 'demo-source', field: 'trend' }] }, path: ['sealedPriceKeys', 0, 'source'], message: 'invalid price source / field' },
  { change: 'price source before field', manifest: { ...sealed, sealedPriceKeys: [{ source: 'unknown-source', field: 'missing' }] }, path: ['sealedPriceKeys', 0, 'source'], message: 'invalid price source / field' },
  { change: 'reference twice', manifest: { ...full, priceReferences: [reference, reference] }, path: ['priceReferences', 1], message: 'duplicate price reference' },
  { change: 'reference without value field', manifest: withReference({ field: 'trend-foil' }), path: ['priceReferences', 0, 'field'], message: 'price reference without value field' },
  { change: 'unknown base', manifest: withReference({ base: 'missing' }), path: ['priceReferences', 0, 'base'], message: 'invalid price reference field' },
  { change: 'base is a value field', manifest: withReference({ base: 'trend-holo' }), path: ['priceReferences', 0, 'base'], message: 'invalid price reference field' },
  { change: 'unknown confirm', manifest: withReference({ confirm: 'missing' }), path: ['priceReferences', 0, 'confirm'], message: 'invalid price reference field' },
  { change: 'confirm equals base', manifest: withReference({ confirm: reference.base }), path: ['priceReferences', 0, 'confirm'], message: 'invalid price reference field' },
  { change: 'base before confirm', manifest: withReference({ base: 'missing', confirm: 'missing' }), path: ['priceReferences', 0, 'base'], message: 'invalid price reference field' },
])('manifest rules name the field they reject: $change', ({ manifest, path, message, others }) => {
  const issues = gameManifestSchema.safeParse(manifest).error!.issues.map(i => ({ path: i.path, message: i.message }));
  if (others) expect(issues).toContainEqual({ path, message }); else expect(issues).toEqual([{ path, message }]);
});

// TCG-39: `pnpm module:check` stages 1 to 5 (files, registration, manifest, probe list, contract with `fixtures/context.ts`) hold for every module.
test.each(modules)('$manifest.id passes module:check', async game => {
  expect(await checkModule(game.manifest.id)).toBeNull();
}, 30_000);
