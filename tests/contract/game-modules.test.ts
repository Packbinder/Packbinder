import { modules } from '../../modules/games';
import { expect, test } from 'vitest';
import { checkContract } from './check-contract';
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
