'use server';
import { searchCatalogAndOwn } from '@/core/collection/repo/list';
import { getItem } from '@/core/catalog/read';
import { privateProduct } from '@/core/collection/repo/store';
import { addOpeningContent, openEntry, openingView, previewOpening, resetOpening, type OpeningView } from '@/core/collection/opening';

export type { OpeningView } from '@/core/collection/opening';
import type { EntryInput } from '@/core/collection/types';
import type { Locale } from '@/i18n/routing';
import { userAction } from './action';
import { gameOf, pick, pickName } from './collection-data';

// Öffnen mit Einstand (Spec Öffnen §2/§5, Plan O2 → O3): nur über die Kern-Kommandos und den Action-Wrapper. Der Kern prüft Konto,
// Status, Merkmale und Stundengrenze; hier werden nur die Typen der Zeilen aus dem Client bereinigt.

/** Eine Inhalts-Zeile aus dem Dialog; `purchaseMinor` nur, wenn der Kaufpreis von Hand gesetzt ist. */
export type ContentLine = {
  itemId?: string | null; ownProductId?: string | null; quantity: number; language: string; variant?: string | null; condition: string;
  gradeCompany?: string | null; gradeLabel?: string | null; gradeCert?: string | null;
  purchaseMinor?: number | null; purchaseCurrency?: string; note?: string;
};

/** Ein Treffer der Inhalt-Suche im Öffnen-Dialog: Art, Name in der Sprache der Seite, Sprachen und (Karten) Varianten des Objekts. */
export type OpeningSearchHit = { id: string; kind: 'card' | 'sealed'; own: boolean; name: string; category: string | null; set: string | null; number: string | null;
  languages: string[]; variants: { id: string; label: string }[] };
const str = (value: unknown, max = 200) => (typeof value === 'string' ? value.slice(0, max) : '');
const num = (value: unknown) => (typeof value === 'number' ? value : Number.NaN);
function contentInputs(lines: unknown): EntryInput[] {
  return (Array.isArray(lines) ? lines.slice(0, 201) : []).map((raw): EntryInput => {
    const line = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const target = str(line.ownProductId) ? { ownProductId: str(line.ownProductId) } : { itemId: str(line.itemId) };
    return { ...target, quantity: num(line.quantity), language: str(line.language, 20), variant: str(line.variant, 60) || null, condition: str(line.condition, 20),
      purchaseMinor: line.purchaseMinor == null ? null : num(line.purchaseMinor), note: str(line.note, 501),
      ...(str(line.purchaseCurrency, 3) && { purchaseCurrency: str(line.purchaseCurrency, 3) }),
      gradeCompany: str(line.gradeCompany, 21) || null, gradeLabel: str(line.gradeLabel, 200) || null, gradeCert: str(line.gradeCert, 200) || null };
  });
}
const openOptions = (open: unknown) => { const o = (open && typeof open === 'object' ? open : {}) as Record<string, unknown>; return { quantity: num(o.quantity), date: str(o.date, 10) }; };

/** Öffnet Stückzahl und Datum eines Sealed-Postens, mit dem Inhalt der Zeilen in einem Schritt (leer: „später weiter erfassen“). */
export const openEntryAction = userAction(async (ctx, entryId: string, open: { quantity: number; date: string }, lines: ContentLine[]) =>
  ({ id: (await openEntry(ctx, str(entryId), openOptions(open), contentInputs(lines))).id }));
/** „Inhalt ergänzen“ an einer bestehenden Öffnung; die Öffnung verteilt neu (rekursiv). */
export const addOpeningContentAction = userAction(async (ctx, openingId: string, lines: ContentLine[]): Promise<OpeningView> =>
  addOpeningContent(ctx, str(openingId), contentInputs(lines)));
/** Vorschau der Verteilung ohne Änderung; mit `open` für einen noch aktiven Posten, sonst für eine bestehende Öffnung. */
export const previewOpeningAction = userAction(async (ctx, entryId: string, lines: ContentLine[], open?: { quantity: number; date: string }): Promise<OpeningView> =>
  previewOpening(ctx, str(entryId), contentInputs(lines), open ? openOptions(open) : undefined));
/** „Doch nicht geöffnet“ mit Rückfrage: `remove` entfernt den Inhalt, `detach` behält und löst ihn. */
export const resetOpeningAction = userAction(async (ctx, openingId: string, mode: 'remove' | 'detach') =>
  ({ id: (await resetOpening(ctx, str(openingId), mode)).id }));

/** Stand einer Öffnung für den Dialog „Inhalt ergänzen“ und für die Liste am geöffneten Posten (Plan O3). */
export const openingViewAction = userAction(async (ctx, openingId: string): Promise<OpeningView> => openingView(ctx, str(openingId)));

/**
 * Inhalt-Suche im Dialog wie beim Hinzufügen (Spec Öffnen §5): Karten (bei Spielen mit Karten) und Sealed, Katalog und eigene Produkte
 * des Kontos; Karten mit ihren erlaubten Varianten (Nachbesserung PR #59: Display → Booster → Karten).
 */
export const openingSearchAction = userAction(async (ctx, gameId: string, query: string, locale: Locale): Promise<OpeningSearchHit[]> => {
  const l = locale === 'de' ? ('de' as const) : ('en' as const);
  const game = gameOf(str(gameId)); if (!game) return [];
  const kinds = game.kind === 'full' ? (['card', 'sealed'] as const) : (['sealed'] as const);
  const out: OpeningSearchHit[] = [];
  for (const kind of kinds) for (const hit of await searchCatalogAndOwn(ctx, { gameId: game.id, query: str(query, 100), kind })) {
    const variants = kind === 'card' ? (hit.own ? privateProduct(ctx, hit.id)?.variants : (await getItem(hit.id))?.variants) ?? [] : [];
    out.push({ id: hit.id, kind, own: hit.own, name: pickName(hit.name, l), category: hit.category, set: hit.set ? hit.set.code : null, number: hit.number,
      languages: hit.languages?.length ? hit.languages : game.languages,
      variants: variants.map(id => ({ id, label: pick(game.variants.find(v => v.id === id)?.names ?? { de: id, en: id }, l) })) });
  }
  return out;
});

/** Namen der Objekte einer Öffnung für die Inhaltsliste: Katalog in der Sprache der Seite, eigene Produkte so wie sie sind. */
export const openingNamesAction = userAction(async (ctx, ids: string[], locale: Locale): Promise<Record<string, string>> => {
  const l = locale === 'de' ? ('de' as const) : ('en' as const);
  const out: Record<string, string> = {};
  for (const id of [...new Set((Array.isArray(ids) ? ids : []).slice(0, 250))]) {
    if (typeof id !== 'string') continue;
    const item = await getItem(id);
    if (item) { out[id] = pickName({ en: item.nameEn, de: item.nameDe }, l); continue; }
    const own = privateProduct(ctx, id);
    if (own) out[id] = own.name;
  }
  return out;
});
