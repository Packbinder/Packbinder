import { z } from 'zod';
import { catalogFieldSchema, OWN_ORIGIN } from '../catalog/fields';
import { IMPORTED_SOURCE } from '../pricing/imported';
import type { CatalogRecord } from '../catalog/records';
import type { LoaderContext } from './game-module';
export const sourceModuleSchema = z.strictObject({
  // `imported` ist im Tagesstand für übernommenen Wertverlauf reserviert (Spec Karten §3).
  id: z.string().regex(/^[a-z][a-z0-9-]*$/).refine(id => id !== OWN_ORIGIN && id !== IMPORTED_SOURCE, 'reserved source ID'),
  // Anzeigename in Texten wie „Link zur Produktseite bei …“; Pflicht für Quellen mit parseProductUrl (Vertragstest).
  name: z.string().min(1).max(60).optional(),
  attribution: z.strictObject({ de: z.string().min(1), en: z.string().min(1) }),
  // Pflichthinweis der Quelle (Riot: „Legal Jibber Jabber“): in der Fußzeile jeder Katalog-Seite eines eingeschalteten Spiels, das sie nutzt,
  // unabhängig von Bildern und Preisen (Spec Riftbound §2.1, `sourceNotices`).
  notice: z.strictObject({ de: z.string().min(1), en: z.string().min(1) }).optional(),
  url: z.url({ protocol: /^https$/ }), license: z.string().min(1), models: z.array(z.enum(['a', 'ci', 'b'])).min(1),
  packageFields: z.array(catalogFieldSchema), keys: z.enum(['one', 'many']).default('one'),
  minIntervalMs: z.number().int().min(50), hosts: z.array(z.string().min(1)).min(1),
  capabilities: z.strictObject({ catalog: z.boolean(), productList: z.boolean(), prices: z.strictObject({ fields: z.record(z.string().min(1), z.strictObject({ currency: z.string().regex(/^[A-Z]{3}$/) })) }) }),
  // Eine Preisquelle liefert genau eine Währung (Spec Preise §7.7a); Pflicht, sobald sie Preisfelder hat.
  currency: z.string().regex(/^[A-Z]{3}$/).optional(),
  // Ohne gespeicherte Einstellung gilt dieser Standard (`sourceEnabled`, Spec Preise §7.1).
  defaultEnabled: z.boolean().default(true),
  // Begrenzter Mehrfachabruf (`readText`/`readJson`): höchstens so viele Anfragen in einem gleitenden 24-Stunden-Fenster,
  // geführt im Kern über alle Spiele, Endpunkte, Wiederholungen und Weiterleitungen (Spec Preise §7.2).
  requestBudget: z.strictObject({ perDay: z.number().int().positive() }).optional(),
  // Marktwerte gelten nur für Posten in diesen Sprachen (TCGCSV: nur Englisch, Spec Preise §7.3); ohne Angabe für alle.
  marketLanguages: z.array(z.string().min(1)).min(1).optional(),
  // Ein Preis-Schlüssel dieser Quelle gilt nur, wenn genau ein Objekt ihn trägt; sonst „Schlüssel mehrdeutig“ (Spec Preise §7.3).
  exclusivePriceKeys: z.boolean().default(false),
}).superRefine((s, ctx) => {
  const currencies = new Set(Object.values(s.capabilities.prices.fields).map(f => f.currency));
  if (currencies.size && (!s.currency || currencies.size > 1 || !currencies.has(s.currency))) ctx.addIssue({ code: 'custom', message: 'price fields need the one source currency' });
});
export type ParsedProductUrl = { gameKey: string; categoryKey: string; productSlug: string };
export type CachedProduct = { externalId: string; name: string; category: string; expansionId?: string };
export type CachedProductContext = { readCachedJson(url: string): Promise<unknown | null>; signal: AbortSignal };
export type ProductLinkInput = { path?: string; name: string; gameKey: string; country: string; language: string; minCondition: string };
export type PriceGuideContext = {
  readJsonArray(url: string, key: string): AsyncIterable<unknown>; metadata: Record<string, unknown>; signal: AbortSignal;
  /** Begrenzter Mehrfachabruf, nur für Quellen mit `requestBudget`: je Aufruf eine Anfrage, gemeinsamer Abstand und Budget im Kern. */
  readText(url: string): Promise<string>;
  readJson(url: string): Promise<unknown>;
};
export type ImageSize = 'small' | 'large';
/**
 * Bildquelle eines Moduls (Spec Bilder B1c): Der Kern speichert nur den Verweis (`imageRef`), das Modul baut daraus die URL.
 * `url` gibt für einen ungültigen Verweis `null`; eine unbekannte Sprache nimmt die Standardsprache der Quelle.
 */
export type ImageSource = {
  attribution: { de: string; en: string };
  /** Hinweis in der Fußzeile, solange Bilder dieser Quelle an sind (Lorcana, Spec Bilder B1a). */
  notice?: { de: string; en: string };
  hosts: readonly string[]; minIntervalMs: number;
  /** Felder der Katalogantwort, die der Abruf für den Verweis behalten muss (sonst entfernt er Bildfelder, Spec Bilder B1b). */
  fields?: readonly string[];
  url(ref: string, size: ImageSize, language?: string): string | null;
  /** Sealed ohne eigenen Verweis (Spec Bilder B1d (2)): Verweis aus einem vorhandenen Preis-Schlüssel dieser Quelle oder `null`. */
  sealed?: { refFromKey(externalId: string): string | null };
};
/** Eine Produktgruppe der Quelle mit allen Produkten, die ein Bild haben (Produktcache, Spec Bilder B1d (2)). */
export type ProductImageGroup = { groupId: string; groupName: string; groupCode: string | null; products: { ref: string; name: string }[] };
export type SourceModule = z.infer<typeof sourceModuleSchema> & {
  images?: ImageSource;
  parseProductUrl?(url: string): ParsedProductUrl | null;
  cachedProductList?(ctx: CachedProductContext, config: Record<string, unknown>): Promise<CachedProduct[] | null>;
  slugify?(name: string): string;
  productLink?(input: ProductLinkInput): string;
  priceGuide?(ctx: PriceGuideContext, config: Record<string, unknown>): AsyncIterable<{ externalId: string; fields: Record<string, number | null> }>;
  priceGuideCreatedAt?(metadata: Record<string, unknown>): string | null;
  /** Produktlisten mit Bild im selben Worker-Lauf und Budget wie die Preise; `fresh` überspringt kürzlich geladene Gruppen ohne Abruf. */
  productImages?(ctx: PriceGuideContext, config: Record<string, unknown>, opts: { fresh(groupId: string): boolean; limit: number }): AsyncIterable<ProductImageGroup>;
  /** Datenstand vor dem Laden (z. B. `last-updated.txt`): unverändert und gleicher Umfang → Tag `ok` ohne Neuladen (Spec Preise §7.2). */
  priceGuideVersion?(ctx: PriceGuideContext, config: Record<string, unknown>): Promise<string>;
  productList?(ctx: LoaderContext, config: Record<string, unknown>): Promise<{ records: Extract<CatalogRecord, { type: 'sealed' }>[]; categories: string[] }>;
};
