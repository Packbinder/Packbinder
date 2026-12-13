import { expect, test } from 'vitest';
import { manifest as oneManifest } from '../one-piece/manifest';
import { manifest as riftManifest } from '../riftbound/manifest';
import { vanguard } from '../vanguard/loader';
import { createSealedModule } from './create-sealed-module';
import oneResponses from '../one-piece/fixtures/responses.json';
import riftResponses from '../riftbound/fixtures/responses.json';
import vanguardResponses from '../vanguard/fixtures/responses.json';
import { checkContract } from '../../../tests/contract/check-contract';
import { collect, moduleContext } from '../../../tests/helpers/module-context';
// One Piece and Riftbound have cards since TCG-13; their sealed part is this module (both loader tests compare it). Vanguard is sealed only (TCG-16).
for (const [module, data] of [[createSealedModule(oneManifest), oneResponses], [createSealedModule(riftManifest), riftResponses], [vanguard, vanguardResponses]] as const) {
  test(`${module.manifest.id}: recorded contract and sealed price key`, async () => {
    if (module.manifest.kind === 'sealed') expect(await checkContract(module, moduleContext(data).ctx)).toEqual([]);
    const rows = await collect(module, moduleContext(data).ctx);
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.type).toBe('sealed'); if (row.type !== 'sealed') throw Error('sealed');
      expect(module.manifest.sealedCategories.map[row.category.value]).toBeTruthy();
      expect(row.priceKeys).toEqual([{ source: 'cardmarket', externalId: row.keys[0].externalId, field: 'trend' }]);
      expect(row.origin.category).toBe('packbinder');
    }
  });
  test(`${module.manifest.id}: every allowed category occurs in the recording and produces sealed`, async () => {
    const products = Object.values(data)[0].products;
    const rows = await collect(module, moduleContext(data).ctx);
    for (const category of Object.keys(module.manifest.sealedCategories.map)) {
      const recorded = products.filter(p => p.categoryName === category);
      expect(recorded.length, category).toBeGreaterThan(0);
      expect(rows.some(r => r.type === 'sealed' && r.category.value === category && recorded.some(p => String(p.idProduct) === r.keys[0].externalId)), category).toBe(true);
    }
  });
  test(`${module.manifest.id}: excludes assembled sets, dice, coins and lots, skips invalid without losing remaining rows`, async () => {
    const url = Object.keys(data)[0]; const category = Object.keys(module.manifest.sealedCategories.map)[0];
    const context = moduleContext({ [url]: { products: [
      ...['RB Set', 'Partial Set', 'Dice', 'Coins', 'One Piece Lots'].map((categoryName, i) => ({ idProduct: i + 10, categoryName, name: 'Synthetic excluded' })),
      { idProduct: 91, categoryName: category },
      { idProduct: 92, idExpansion: 0, categoryName: category, name: 'Synthetic valid' },
    ] } });
    const rows = await collect(module, context.ctx);
    expect(rows).toHaveLength(1); expect(rows[0]).toMatchObject({ nameEn: 'Synthetic valid' });
    expect(context.logs.map(l => JSON.parse(l)).filter(l => l.skippedCategory)).toHaveLength(5);
    expect(context.logs.map(l => JSON.parse(l)).find(l => l.invalid)).toEqual({ invalid: { source: 'cardmarket', externalId: '91', reason: 'schema' } });
  });
}
