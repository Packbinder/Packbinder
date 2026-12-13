import { createHash } from 'node:crypto';
import { z } from 'zod';
import { normalizeSearch } from './normalize';
export const sourceKeySchema = z.strictObject({ source: z.string().min(1), externalId: z.string().min(1) });
export type SourceKey = z.infer<typeof sourceKeySchema>;
const origin = z.record(z.string(), z.string().min(1));
export const catalogRecordSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('set'), keys: z.array(sourceKeySchema).min(1), code: z.string().min(1), nameEn: z.string().min(1), nameDe: z.string().optional(), releaseDate: z.string().optional(), itemCount: z.number().int().nonnegative().optional(), detailHash: z.string().optional(), origin }),
  z.strictObject({ type: z.literal('card'), setKey: sourceKeySchema, number: z.string(), nameEn: z.string().min(1), nameDe: z.string().optional(), rarity: z.string().optional(), imageRef: z.string().min(1).optional(), variants: z.array(z.string()), sourceKeys: z.array(sourceKeySchema), priceKeys: z.array(z.strictObject({ variant: z.string(), source: z.string().min(1), externalId: z.string().min(1), field: z.string().min(1) })),
    // Secondary keys this card must no longer carry (an override released them); the apply step drops them with their price keys.
    withdrawnKeys: z.array(sourceKeySchema).optional(), origin }),
  z.strictObject({ type: z.literal('sealed'), setKey: sourceKeySchema.optional(), nameEn: z.string().min(1), editionNote: z.string().optional(), keys: z.array(sourceKeySchema).min(1), category: z.strictObject({ source: z.string().min(1), value: z.string() }), priceKeys: z.array(z.strictObject({ source: z.string().min(1), externalId: z.string().min(1), field: z.string().min(1) })), languages: z.array(z.string()).optional(), releaseDate: z.string().optional(), origin }),
  z.strictObject({ type: z.literal('set-complete'), setKey: sourceKeySchema }),
]);
export type CatalogRecord = z.infer<typeof catalogRecordSchema>;
export type CardRecord = Extract<CatalogRecord, { type: 'card' }>;
// Emit canonical JSON in bounded pieces: hashing a full catalog must not clone it
// or allocate its complete serialized representation. Key arrays remain unordered.
function* canonicalParts(value: unknown, key = ''): Generator<string> {
  if (Array.isArray(value)) {
    yield '[';
    if (['keys', 'sourceKeys', 'priceKeys'].includes(key)) {
      const rows = value.map(v => [...canonicalParts(v)].join('')).sort((a, b) => a.localeCompare(b));
      for (let n = 0; n < rows.length; n++) { if (n) yield ','; yield rows[n]; }
    } else {
      for (let n = 0; n < value.length; n++) { if (n) yield ','; yield* canonicalParts(value[n]); }
    }
    yield ']';
  } else if (value && typeof value === 'object') {
    // JSON enumerates integer properties numerically, even after insertion in
    // lexical order. Preserve the previous Object.fromEntries/JSON.stringify hash.
    const keys = Object.keys(Object.fromEntries(Object.keys(value).sort((a, b) => a.localeCompare(b)).map(k => [k, null])));
    yield '{'; let comma = false;
    for (const k of keys) {
      const v = (value as Record<string, unknown>)[k];
      if (v === undefined || typeof v === 'function' || typeof v === 'symbol') continue;
      if (comma) yield ','; comma = true;
      yield JSON.stringify(k) + ':'; yield* canonicalParts(v, k);
    }
    yield '}';
  } else { yield JSON.stringify(value) ?? 'null'; }
}
export function canonicalJson(value: unknown): string { return [...canonicalParts(value)].join(''); }
export function canonicalHash(record: unknown): string {
  const hash = createHash('sha256'); let buffer = '';
  for (const part of canonicalParts(record)) {
    buffer += part; if (buffer.length >= 64 * 1024) { hash.update(buffer); buffer = ''; }
  }
  return hash.update(buffer).digest('hex');
}
export { normalizeSearch };
/** Suchfeld eines Objekts: englischer und, falls vorhanden, deutscher Name (Suche in beiden Sprachen). */
export function itemSearchText(nameEn: string, nameDe: string | null | undefined): string { return normalizeSearch([nameEn, nameDe].filter(Boolean).join(' ')); }
