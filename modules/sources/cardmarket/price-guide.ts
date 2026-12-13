import { z } from 'zod';
import type { PriceGuideContext } from '../../../src/core/modules/source-module';
const fields = ['trend', 'trend-holo', 'trend-foil', 'avg7', 'avg7-foil', 'avg30', 'avg30-foil'] as const;
const price = z.number().finite().nonnegative().nullable().optional();
const rowSchema = z.object({ idProduct: z.number().int().positive(), trend: price, 'trend-holo': price, 'trend-foil': price, avg7: price, 'avg7-foil': price, avg30: price, 'avg30-foil': price });
export async function* priceGuide(ctx: PriceGuideContext, config: Record<string, unknown>) {
  const id = z.number().int().positive().parse(config.idGame);
  for await (const raw of ctx.readJsonArray(`https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_${id}.json`, 'priceGuides')) {
    const row = rowSchema.parse(raw);
    yield { externalId: String(row.idProduct), fields: Object.fromEntries(fields.map(field => [field, row[field] as number | null | undefined ?? null])) };
  }
}
export function priceGuideCreatedAt(metadata: Record<string, unknown>): string | null {
  const value = metadata.createdAt;
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) throw Error('Preis-Guide ohne gültiges createdAt');
  return value;
}
// Recorder boundary: preserve identifiers and shape; replace ALL remaining numeric values. `0` and `null` stay as they are:
// they carry no price, only the role „kein Wert“ bzw. „nicht geprüft“ of a reference field (Spec Preise §5).
export function syntheticGuide(input: { version: number; createdAt: string; priceGuides: Record<string, unknown>[] }) {
  return { version: input.version, createdAt: input.createdAt, priceGuides: input.priceGuides.map(row => {
    let n = 0; return Object.fromEntries(Object.entries(row).map(([key, value]) => [key, key === 'idProduct' || key === 'idCategory' || value === null || value === 0 ? value : typeof value === 'number' ? Number((1.23 + n++ * 1.11).toFixed(2)) : value]));
  }) };
}
