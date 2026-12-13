import { z } from 'zod';
import type { PriceGuideContext } from '../../../src/core/modules/source-module';
import { SourceFetchError } from '../../../src/core/catalog/fetch';
// TCGCSV (Spec Preise §7.2): `last-updated.txt`, je Kategorie die Gruppen, je Gruppe die Preise. Gespeichert wird nur
// `marketPrice` (§7.4); Schlüssel ist `productId:subTypeName` (§7.3), der Untertyp gehört zum Schlüssel, nicht zum Feld.
export const BASE = 'https://tcgcsv.com';
const id = z.number().int().positive();
export const configSchema = z.object({ categoryId: id, subTypes: z.record(z.string().min(1), z.string().min(1)) })
  .refine(c => new Set(Object.values(c.subTypes)).size === Object.values(c.subTypes).length, 'subTypes: höchstens ein Untertyp je Variante');
const groupSchema = z.object({ groupId: id });
const priceSchema = z.object({ productId: id, subTypeName: z.string().min(1), marketPrice: z.number().finite().nonnegative().nullable().optional() });
// Eine Liste gilt nur als geladen, wenn `success` wahr ist und jede Zeile dem Schema entspricht; HTTP 200 allein reicht nicht.
function envelope<T>(url: string, value: unknown, row: z.ZodType<T>): T[] {
  const parsed = z.object({ success: z.literal(true), errors: z.array(z.unknown()), results: z.array(row) }).safeParse(value);
  if (!parsed.success) throw new SourceFetchError('tcgcsv', url, 200, 'Ungültiger Umschlag oder Liste');
  return parsed.data.results;
}
/** Datenstand der Quelle (Inhalt von `last-updated.txt`), zugleich `dataCreatedAt` des Imports. */
export async function priceGuideVersion(ctx: PriceGuideContext): Promise<string> {
  const url = `${BASE}/last-updated.txt`; const text = (await ctx.readText(url)).trim();
  const at = Date.parse(text.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
  if (!Number.isFinite(at)) throw new SourceFetchError('tcgcsv', url, 200, 'Ungültiges last-updated');
  const version = new Date(at).toISOString(); ctx.metadata.lastUpdated = version; return version;
}
/** Alle Gruppen der Kategorie, jede vollständig; ein Fehler in einer Gruppe bricht den Import des Spiels ab (kein NULL, §7.2). */
export async function* priceGuide(ctx: PriceGuideContext, config: Record<string, unknown>) {
  const { categoryId } = configSchema.parse(config);
  const groupsUrl = `${BASE}/tcgplayer/${categoryId}/groups`;
  for (const group of envelope(groupsUrl, await ctx.readJson(groupsUrl), groupSchema)) {
    ctx.signal.throwIfAborted();
    const url = `${BASE}/tcgplayer/${categoryId}/${group.groupId}/prices`;
    for (const row of envelope(url, await ctx.readJson(url), priceSchema)) yield { externalId: `${row.productId}:${row.subTypeName}`, fields: { marketPrice: row.marketPrice ?? null } };
  }
}
export function priceGuideCreatedAt(metadata: Record<string, unknown>): string | null {
  return typeof metadata.lastUpdated === 'string' ? metadata.lastUpdated : null;
}
/**
 * Preis-Schlüssel einer (Objekt, Variante) aus einer TCGplayer-Produkt-ID der Katalogquelle (§7.3): Untertyp aus der Tabelle des
 * Manifests, Sealed (`variant` null) nur `Normal`. Ohne ID, ohne Untertyp der Variante oder bei ungültiger ID: kein Schlüssel.
 */
export function tcgcsvExternalId(config: Record<string, unknown> | undefined, variant: string | null, productId: unknown): string | null {
  const parsed = configSchema.safeParse(config); if (!parsed.success) return null;
  const pid = typeof productId === 'string' && /^[1-9]\d*$/.test(productId) ? Number(productId) : productId;
  if (!id.safeParse(pid).success) return null;
  const subType = variant === null ? 'Normal' : Object.entries(parsed.data.subTypes).find(([, v]) => v === variant)?.[0];
  return subType ? `${pid}:${subType}` : null;
}
// Recorder-Grenze: IDs und Untertypen bleiben, jede Preiszahl wird ersetzt; `null` bleibt (kein Marktpreis).
export function syntheticPrices(input: { success: boolean; errors: unknown[]; results: Record<string, unknown>[] }) {
  let n = 0;
  return { ...input, results: input.results.map(row => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, /Price$/.test(key) && typeof value === 'number' ? Number((0.37 + n++ * 0.91).toFixed(2)) : value]))) };
}
