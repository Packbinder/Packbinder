import { catalogRecordSchema } from '../../src/core/catalog/records';
import { gameManifestSchema } from '../../src/core/modules/game-manifest';
import type { LoaderContext } from '../../src/core/modules/game-module';
import { OWN_ORIGIN, originField } from '../../src/core/catalog/fields';
import { forbiddenContent } from '../gates/fixture-content-rules';
export async function checkContract(module: { manifest: unknown; load(ctx: LoaderContext): AsyncIterable<unknown> }, ctx: LoaderContext): Promise<string[]> {
  const errors: string[] = []; const result = gameManifestSchema.safeParse(module.manifest);
  if (!result.success) errors.push(...result.error.issues.map(i => `manifest: ${i.path.join('.')}: ${i.message}`));
  const m = module.manifest as { kind?: string; sources?: Record<string, unknown>; variants?: { id?: string }[] };
  const sources = new Set([OWN_ORIGIN, ...Object.keys(m.sources ?? {})]);
  let sets = 0; let cards = 0; let sealed = 0;
  for await (const value of module.load(ctx)) {
    errors.push(...forbiddenContent(value));
    const parsed = catalogRecordSchema.safeParse(value);
    if (!parsed.success) errors.push(...parsed.error.issues.map(i => `record: ${i.path.join('.')}: ${i.message}`));
    const r = value as { type?: string; origin?: Record<string, string>; variants?: string[] };
    for (const s of Object.values(r.origin ?? {})) if (!sources.has(s)) errors.push(`origin: ${s}`);
    if (r.type !== 'set-complete') for (const [field, fieldValue] of Object.entries(value as object)) {
      const key = originField(field); if (fieldValue !== undefined && field !== 'origin' && key && !r.origin?.[key]) errors.push(`origin missing: ${field}`);
      if (fieldValue !== undefined && ['setKey', 'category', 'priceKeys'].includes(field) && r.origin?.[field] !== OWN_ORIGIN) errors.push(`origin must be ${OWN_ORIGIN}: ${field}`);
    }
    if (r.type === 'card') for (const v of r.variants ?? []) if (!m.variants?.some(known => known.id === v)) errors.push(`variant: ${v}`);
    if (parsed.success) {
      if (parsed.data.type === 'set') sets++;
      if (parsed.data.type === 'card' && parsed.data.number.trim()) cards++;
      if (parsed.data.type === 'sealed') sealed++;
    }
  }
  if (m.kind === 'full' && !sets) errors.push('set missing');
  if (m.kind === 'full' && !cards) errors.push('card missing');
  if (m.kind === 'sealed' && !sealed) errors.push('sealed missing');
  return errors;
}
