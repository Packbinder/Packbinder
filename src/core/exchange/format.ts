import { IDEA_TOPICS } from '../ideas/topics';
import { z } from 'zod';
import { versionSchema } from '../catalog/package-format';
import { GRADE_CERT_MAX, GRADE_COMPANIES, GRADE_LABEL_MAX } from '../collection/grading';
import { fail } from '../collection/rules';
const id = z.string().min(1).max(200);
const text = z.string().max(500);
const timestamp = z.iso.datetime({ offset: true });
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const kind = z.enum(['card', 'sealed']);
const strings = z.array(z.string().min(1).max(120)).max(100);
const key = z.object({ source: id, externalId: id }).strict();
export const setDescriptorSchema = z.object({ id, code: text, nameEn: text, nameDe: text.nullable(), keys: z.array(key) }).strict();
export const itemDescriptorSchema = z.object({
  id, gameId: id, kind, set: setDescriptorSchema.nullable(), number: text.nullable(), nameEn: text, nameDe: text.nullable(),
  variants: strings.nullable(), languages: strings.nullable(), category: text.nullable(), rarity: text.nullable(),
  editionNote: text.nullable(), releaseDate: day.nullable(), keys: z.array(key),
}).strict();
const sourceRef = z.object({ source: id, url: z.string().max(500).optional(), externalId: id.optional(), evidence: z.enum(['none', 'ambiguous', 'unique']) }).strict();
export const ownProductSchema = z.object({
  id, gameId: id, kind, name: z.string().trim().min(1).max(120), category: text.nullable(), languages: strings.min(1),
  editionNote: text.nullable(), releaseDate: day.nullable(), setId: id.nullable(), set: setDescriptorSchema.nullable(),
  number: text.nullable(), rarity: text.nullable(), variants: strings, sourceRef: sourceRef.nullable(),
  state: z.enum(['private', 'public', 'merged']), promotedItemId: id.nullable(), createdAt: timestamp,
  restoredItem: itemDescriptorSchema.nullable(),
  // Zurückgehalten (Umzug PKMN Studio): nicht in Prüflisten, nicht befördert. Fehlt in älteren Exporten (dann nicht zurückgehalten).
  reviewHeld: z.boolean().optional(),
}).strict();
// Grading (Spec Grading §4); fehlt in älteren Exporten (dann roh). Paare und Art prüft das Wiederherstellen.
const grade = { gradeCompany: z.enum(GRADE_COMPANIES).nullable().optional(), gradeLabel: z.string().max(GRADE_LABEL_MAX).nullable().optional(), gradeCert: z.string().max(GRADE_CERT_MAX).nullable().optional() };
export const entrySchema = z.object({
  id, itemId: id.nullable(), ownProductId: id.nullable(), viaOwnProductId: id.nullable(),
  quantity: z.number().int().min(1).max(10000), language: id, variant: id.nullable(), condition: id,
  // Währung des Kaufpreises (Spec Preise §7.7); ältere Exporte haben immer `EUR`. Bekannt sein muss sie erst beim Wiederherstellen.
  purchaseMinor: z.number().int().min(0).max(10000000).nullable(), purchaseCurrency: z.string().regex(/^[A-Z]{3}$/), purchaseDate: day.nullable(),
  folderId: id.nullable(), note: z.string().max(500), createdAt: timestamp, updatedAt: timestamp,
  // Spec Öffnen §3; fehlen in älteren Exporten (dann aktiv, ohne Herkunft, nicht von Hand). Den Baum prüft das Wiederherstellen.
  status: z.enum(['active', 'opened', 'sold', 'ordered']).optional(), statusAt: day.nullable().optional(), openedFromEntryId: id.nullable().optional(),
  purchaseManual: z.boolean().optional(),
  // Eigenes Foto (Spec Bilder B4): die Datei nennt nur, dass es eines gibt; die Bilder kommen als ZIP („Fotos wiederherstellen“).
  photo: z.boolean().optional(),
  // Verkauf (Spec Verkaufen §1), nur bei `sold`; fehlen in älteren Exporten (dann unbekannt). Währung und Status prüft das Wiederherstellen.
  saleMinor: z.number().int().min(0).max(10000000).nullable().optional(), saleCurrency: z.string().regex(/^[A-Z]{3}$/).nullable().optional(),
  saleFeesMinor: z.number().int().min(0).max(10000000).nullable().optional(), salePlatform: z.string().max(60).nullable().optional(),
  ...grade,
}).strict();
// Liste „Zu klären“ (Nachtrag Abgleich §2, optional): Zeilen eines Konto-Imports mit Grund und Angaben; Verweise auf Ordner, Posten und
// Objekte dieser Datei bildet das Wiederherstellen ab.
const short = (max: number) => z.string().max(max).nullable();
export const pendingSchema = z.object({
  id, reason: z.string().regex(/^[a-z][a-z-]{0,39}$/), kind, gameId: id.nullable(), name: z.string().trim().min(1).max(200), setName: short(200),
  number: short(50), category: short(60), variant: short(60), language: short(20), condition: short(20), quantity: z.number().int().min(0).max(1_000_000_000),
  purchaseMinor: z.number().int().min(0).max(10000000).nullable(), purchaseCurrency: z.string().regex(/^[A-Z]{3}$/), purchaseDate: day.nullable(),
  folderId: id.nullable(), note: z.string().max(500), status: z.enum(['active', 'opened', 'sold', 'ordered']), statusAt: day.nullable(), openedFromEntryId: id.nullable(),
  itemId: id.nullable(), createdAt: timestamp, ...grade,
  // Druck aus einer fremden Datei ohne Abbildung (Spec Fremd-Import §2); fehlt in älteren Exporten.
  variantHint: short(60).optional(),
}).strict();
// Kennung einer Bestellposition (Spec Bestellungen §1): vom Auslesen berechnet, sichtbare ASCII-Zeichen ohne Leerzeichen.
export const orderImportKeySchema = z.string().regex(/^[\x21-\x7e]{1,200}$/);
// Abschnitt `orderImportKeys` (Spec Bestellungen §2, optional): verarbeitete Kennungen; ein späterer Bestell-Import überspringt sie.
const orderImportKeysSchema = z.array(z.object({ key: orderImportKeySchema, createdAt: timestamp }).strict());
const total = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const sourcePart = z.object({ market_minor: total, pieces: total, purchase_minor: total, pieces_without_purchase: total }).strict();
const hint = z.array(z.enum(['fetch-failed', 'stale', 'source-off']));
// Weitere Währung eines Tagesstands (Spec Preise §7.5), aufgebaut wie die EUR-Felder; EUR selbst steht in den Feldern der Zeile.
const currencyPart = z.object({ purchase_fallback_minor: total, cost_minor: total, cost_pieces: total, pieces_without_value: total,
  sources: z.record(id, sourcePart), price_day: day.nullable(), hint }).strict();
export const snapshotSchema = z.object({
  day, gameId: id, kind, purchaseFallbackMinor: total, costMinor: total, pieces: total, piecesWithoutValue: total,
  // Ab M5b1: Stücke mit bekanntem Kaufpreis; fehlt in älteren Exporten und gilt dann als unbekannt.
  costPieces: total.nullable().optional(),
  sources: z.record(id, sourcePart),
  priceDay: day.nullable(), recordedAt: timestamp, origin: z.enum(['job', 'restored']),
  timezone: z.string().refine(v => { try { new Intl.DateTimeFormat('en', { timeZone: v }); return true; } catch { return false; } }),
  hint,
  // Ab Preise Teil 4; fehlt in älteren Exporten (dann nur EUR).
  currencies: z.record(z.string().regex(/^[A-Z]{3}$/).refine(c => c !== 'EUR'), currencyPart).nullable().optional(),
}).strict();
// Abschnitt `themes` (ab M5d, optional): `theme` wird beim Wiederherstellen wie eine hochgeladene Datei geprüft.
export const themesSectionSchema = z.object({
  items: z.array(z.object({ id, kind: z.enum(['file', 'custom']), theme: z.unknown(), createdAt: timestamp, updatedAt: timestamp }).strict()).max(1000),
  preference: z.object({ themeId: id.nullable(), mode: z.enum(['light', 'dark', 'system']) }).strict().nullable(),
}).strict();
export type ThemesSection = z.infer<typeof themesSectionSchema>;
// Abschnitt `ideas` (ab Plan Umzug I1, optional): eigene Vorschläge und Stimmen; Titel und Text prüft das Wiederherstellen wie
// einen neuen Vorschlag. Idee-IDs gelten nur in ihrer Instanz. Keine Anzahlgrenze: Vorschläge wachsen jeden Tag, die Datei
// begrenzt `RESTORE_MAX_BYTES`; Schalter und Tagesgrenze setzt das Wiederherstellen durch (`restoreIdeas`).
export const ideasSectionSchema = z.object({
  topics: z.array(z.object({ ideaId: id, topics: z.array(z.enum(IDEA_TOPICS)).max(8) }).strict()).optional(),
  proposals: z.array(z.object({ id, locale: z.enum(['de', 'en']), title: z.string().max(200), body: z.string().max(1000),
    state: z.enum(['pending', 'approved', 'rejected']), ideaId: id.nullable(), createdAt: timestamp, decidedAt: timestamp.nullable() }).strict()),
  votes: z.array(z.object({ ideaId: id, createdAt: timestamp }).strict()),
}).strict();
export type IdeasSection = z.infer<typeof ideasSectionSchema>;
// Abschnitt `wishlist` (Spec Wunschliste §1, optional): eigene Objekt-Metadaten, denn ein Wunsch ist kein Besitz und legt beim
// Wiederherstellen kein eigenes Produkt an. Merkmale gegen das Ziel prüft das Wiederherstellen.
export const WISHLIST_MAX = 5000;
export const wishlistSectionSchema = z.object({
  items: z.array(itemDescriptorSchema).max(WISHLIST_MAX),
  rows: z.array(z.object({ id, itemId: id, variant: id.nullable(), language: id.nullable(), note: z.string().max(200).nullable(), createdAt: timestamp,
    // Zielpreis (Spec Preis-Hinweise §2); ältere Exporte haben ihn nicht, „nur zusammen“ und die Währung prüft das Wiederherstellen.
    targetMinor: z.number().int().min(1).max(10_000_000).nullable().optional(), targetCurrency: z.string().regex(/^[A-Z]{3}$/).nullable().optional() }).strict()).max(WISHLIST_MAX),
}).strict();
export type WishlistSection = z.infer<typeof wishlistSectionSchema>;
// Abschnitt `valueRules` (Spec Abschlag §3, optional): Schalter und Prozente; die Schlüssel prüft das Wiederherstellen wie die Einstellung.
export const valueRulesSectionSchema = z.object({
  on: z.boolean(), rules: z.array(z.object({ kind: z.enum(['condition', 'language']), key: z.string().min(1).max(20), percent: z.number().int().min(0).max(100) }).strict()).max(200),
}).strict();
export type ValueRulesSection = z.infer<typeof valueRulesSectionSchema>;
// Abschnitt `priceAlerts` (Spec Preis-Hinweise §1, optional): Einstellung je Konto, Grenzen wie in der Einstellung.
export const priceAlertsSectionSchema = z.object({ on: z.boolean(), percent: z.number().int().min(5).max(500), minMinor: z.number().int().min(1).max(10_000_000) }).strict();
export type PriceAlertsSection = z.infer<typeof priceAlertsSectionSchema>;
// Abschnitt `monthlyReport` (Spec Monatsbericht §2.1, optional): nur der Schalter; Marker und Abmeldelink reisen nie mit.
export const monthlyReportSectionSchema = z.object({ on: z.boolean() }).strict();
export type MonthlyReportSection = z.infer<typeof monthlyReportSectionSchema>;
const row = z.record(z.string(), z.union([z.string(), z.number().finite(), z.null()]));
export const exportSchema = z.object({
  format: z.literal('packbinder-export'), version: z.literal(1), exportId: id, createdAt: z.iso.datetime(),
  instance: z.object({ packageVersions: z.record(id, versionSchema) }).strict(),
  account: z.object({ name: z.string().min(1).max(120), country: z.string().min(1).max(100), locale: z.enum(['de', 'en']) }).strict(),
  items: z.array(itemDescriptorSchema), folders: z.array(z.object({ id, name: z.string().trim().min(1).max(60), createdAt: timestamp }).strict()),
  entries: z.array(entrySchema), ownProducts: z.array(ownProductSchema), snapshots: z.array(snapshotSchema),
  addons: z.record(id, z.record(id, z.array(row))), themes: themesSectionSchema.optional(), ideas: ideasSectionSchema.optional(),
  pending: z.array(pendingSchema).optional(), orderImportKeys: orderImportKeysSchema.optional(), wishlist: wishlistSectionSchema.optional(), valueRules: valueRulesSectionSchema.optional(), priceAlerts: priceAlertsSectionSchema.optional(),
  monthlyReport: monthlyReportSectionSchema.optional(),
}).catchall(z.unknown());
export type CollectionExport = z.infer<typeof exportSchema>;
export type ItemDescriptor = z.infer<typeof itemDescriptorSchema>;
export type SetDescriptor = z.infer<typeof setDescriptorSchema>;
export function parseExport(value: unknown): CollectionExport {
  const result = exportSchema.safeParse(value);
  if (result.success) return result.data;
  const field = String(result.error.issues[0]?.path.at(-1));
  const code = ({ quantity: 'INVALID_QUANTITY', purchaseMinor: 'INVALID_PRICE', purchaseDate: 'INVALID_DATE', releaseDate: 'INVALID_DATE', name: 'INVALID_NAME', note: 'INVALID_NOTE', variant: 'INVALID_VARIANT', language: 'INVALID_LANGUAGE', condition: 'INVALID_CONDITION', category: 'INVALID_CATEGORY', gameId: 'UNKNOWN_GAME', url: 'INVALID_URL', gradeCompany: 'INVALID_GRADE_COMPANY', gradeLabel: 'INVALID_GRADE_LABEL', gradeCert: 'INVALID_GRADE_CERT' } as Record<string, string>)[field] ?? 'INVALID_EXPORT';
  return fail(code);
}
