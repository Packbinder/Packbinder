import { z } from 'zod';
import { OWN_ORIGIN } from '../catalog/fields';
import { sourceModules } from './sources';
export const coreCategorySchema = z.enum(['display', 'booster', 'etb_bundle', 'box_collection', 'tin', 'deck', 'blister', 'other']);
const names = z.strictObject({ de: z.string().min(1), en: z.string().min(1) });
const priceRule = z.strictObject({ source: z.string().min(1), field: z.string().min(1) });
// Referenzen der Ausreißerprüfung je Wertfeld (Spec Preise §5): `base` (etwa `avg30`) misst die Abweichung, `confirm` (etwa
// `avg7`) bestätigt die Größenordnung. Nur Felder derselben Quelle und desselben Produkts, nie aus einer anderen Variante;
// gespeichert nur in `price_current`, nie als Wert gezählt.
const priceReference = z.strictObject({ source: z.string().min(1), field: z.string().min(1), base: z.string().min(1), confirm: z.string().min(1).optional() });
export const gameManifestSchema = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9-]*$/), kind: z.enum(['full', 'sealed']), names,
  languages: z.array(z.string().min(1)).min(1), variants: z.array(z.strictObject({ id: z.string().min(1), names })).default([]),
  sources: z.record(z.string().min(1), z.record(z.string(), z.unknown())), primarySource: z.string().min(1),
  priceKeys: z.record(z.string(), z.array(priceRule).min(1)).default({}), sealedPriceKeys: z.array(priceRule).default([]),
  priceReferences: z.array(priceReference).default([]),
  sealedCategories: z.strictObject({ source: z.string().min(1), map: z.record(z.string(), coreCategorySchema) }),
  excludeSets: z.strictObject({ field: z.string().min(1), values: z.array(z.string()) }).optional(),
  // Erwartete Preisdaten in Millionen Zeilen je Spiel (Spec Preise §3, Messung 2026-10-24): für den
  // Einrichtungs-Assistenten (T3.2). Spiele ohne Messung lassen den Wert weg; die Seite zeigt dann keine Größe.
  priceSize: z.strictObject({ initial: z.number().positive(), perYear: z.number().nonnegative() }).optional(),
  // Sets, die ein Lauf nachlädt (Spec Bilder B1b), ohne Angabe `DETAILS_UPGRADE_PER_RUN`. Nur höher, wo ein Set wenige Abrufe kostet;
  // die Grenze schützt die gemeinsame Worker-Queue vor einem stundenlangen Lauf.
  detailsUpgradePerRun: z.number().int().min(1).max(100).optional(),
}).superRefine((m, ctx) => {
  // Jede Regel nennt das erste Feld, das sie verletzt; `pnpm module:check` gibt den Pfad aus.
  const issue = (message: string, path: (string | number)[]) => ctx.addIssue({ code: 'custom', message, path });
  const duplicate = (values: string[]) => values.findIndex((v, i) => values.indexOf(v) !== i);
  const variants = m.variants.map(v => v.id); const registered = sourceModules();
  const ids = Object.keys(m.sources);
  const badSource = ids.find(id => id === OWN_ORIGIN || !registered.some(s => s.id === id));
  if (badSource !== undefined || !ids.includes(m.primarySource)) issue('invalid sources / primarySource', badSource !== undefined ? ['sources', badSource] : ['primarySource']);
  if (!ids.includes(m.sealedCategories.source) || !registered.find(s => s.id === m.sealedCategories.source)?.capabilities.productList) issue('invalid category source', ['sealedCategories', 'source']);
  if (m.kind === 'sealed' && (variants.length || Object.keys(m.priceKeys).length)) issue('sealed has no card variants or price keys', [variants.length ? 'variants' : 'priceKeys']);
  if (m.kind === 'full' && variants.length === 0) issue('full needs variants', ['variants']);
  const twice = duplicate(variants); if (twice >= 0) issue('duplicate variant', ['variants', twice, 'id']);
  const unpriced = variants.find(v => !m.priceKeys[v]?.length) ?? Object.keys(m.priceKeys).find(v => !variants.includes(v));
  if (unpriced !== undefined) issue('price keys required per variant', ['priceKeys', unpriced]);
  for (const [path, rules] of [...Object.entries(m.priceKeys).map(([v, rules]) => [['priceKeys', v], rules] as const), [['sealedPriceKeys'], m.sealedPriceKeys] as const]) {
    const again = duplicate(rules.map(r => `${r.source}/${r.field}`)); if (again >= 0) issue('duplicate price key', [...path, again]);
    for (const [i, r] of rules.entries()) {
      const source = ids.includes(r.source) ? registered.find(s => s.id === r.source) : undefined;
      if (!source?.capabilities.prices.fields[r.field]) issue('invalid price source / field', [...path, i, source ? 'field' : 'source']);
    }
  }
  const valueRules = [...Object.values(m.priceKeys).flat(), ...m.sealedPriceKeys];
  const isValue = (source: string, field: string) => valueRules.some(r => r.source === source && r.field === field);
  const sameReference = duplicate(m.priceReferences.map(r => `${r.source}/${r.field}`)); if (sameReference >= 0) issue('duplicate price reference', ['priceReferences', sameReference]);
  for (const [i, r] of m.priceReferences.entries()) {
    const fields = registered.find(s => s.id === r.source)?.capabilities.prices.fields ?? {};
    const invalid = (f: string) => !fields[f] || fields[f].currency !== fields[r.field]?.currency || isValue(r.source, f);
    if (!isValue(r.source, r.field)) issue('price reference without value field', ['priceReferences', i, 'field']);
    const bad = invalid(r.base) ? 'base' : r.confirm !== undefined && (r.confirm === r.base || invalid(r.confirm)) ? 'confirm' : undefined;
    if (bad) issue('invalid price reference field', ['priceReferences', i, bad]);
  }
});
export type GameManifest = z.infer<typeof gameManifestSchema>;
