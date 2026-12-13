import { z } from 'zod';
export const OWN_ORIGIN = 'packbinder';
export const catalogFieldSchema = z.enum(['code', 'nameEn', 'nameDe', 'releaseDate', 'number', 'rarity', 'variants', 'editionNote', 'languages', 'keys', 'imageRef']);
export type CatalogField = z.infer<typeof catalogFieldSchema>;
export function itemFieldOrigin(origin: Record<string, string>): Record<string, string> {
  const { sourceKeys, ...fields } = origin;
  if (sourceKeys && !fields.keys) fields.keys = sourceKeys;
  return { ...fields, setKey: OWN_ORIGIN, category: OWN_ORIGIN, priceKeys: OWN_ORIGIN };
}
// Metadata (type, counts, hashes) is not catalog content. The remaining fields need provenance.
export function originField(field: string): string | null {
  if (['type', 'itemCount', 'detailHash'].includes(field)) return null;
  return field === 'sourceKeys' || field === 'withdrawnKeys' ? 'keys' : field;
}
