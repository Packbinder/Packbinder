'use server';
import { assignPending, choosePendingLanguage, discardPending, pendingAsOwnProduct, pendingOverview, type PendingOverview, type PendingTarget } from '@/core/collection/pending';
import { userAction } from './action';

// Liste „Zu klären“ (Nachtrag Abgleich §2, Schnittstelle für K3): nur über die Kern-Kommandos und den Action-Wrapper. Der Kern prüft
// Eigentum, Merkmale und Stundengrenze in einer Transaktion; hier werden nur die Typen der Werte aus dem Client bereinigt.
export type { PendingOverview, PendingRow, PendingResult, PendingTarget } from '@/core/collection/pending';
const str = (value: unknown, max = 200) => (typeof value === 'string' ? value.slice(0, max) : '');
function target(raw: unknown): PendingTarget {
  const t = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>; const out: PendingTarget = {};
  if (str(t.ownProductId)) out.ownProductId = str(t.ownProductId); else if (str(t.itemId)) out.itemId = str(t.itemId);
  if (t.language !== undefined) out.language = str(t.language, 20);
  if (t.variant !== undefined) out.variant = str(t.variant, 60) || null;
  if (t.condition !== undefined) out.condition = str(t.condition, 20);
  if (t.quantity !== undefined) out.quantity = typeof t.quantity === 'number' ? t.quantity : Number.NaN;
  if (t.ordered !== undefined) out.ordered = t.ordered === true;
  return out;
}

/** Zeilen und zurückgehaltene eigene Produkte des Kontos mit Anzahl („Zu klären (n)“). */
export const pendingOverviewAction = userAction(async (ctx): Promise<PendingOverview> => pendingOverview(ctx));
/** „Zuordnen“: Objekt aus der Suche (Katalog oder eigenes Produkt), Angaben wahlweise geändert; ohne Objekt das schon gefundene. */
export const assignPendingAction = userAction(async (ctx, id: string, choice: PendingTarget) => {
  const result = await assignPending(ctx, str(id), target(choice)); return { entryId: result.entry?.id ?? null, merged: result.merged };
});
/** „Sprache wählen“ für ein schon gefundenes Objekt (PKMN `CH`). */
export const choosePendingLanguageAction = userAction(async (ctx, id: string, language: string) => {
  const result = await choosePendingLanguage(ctx, str(id), str(language, 20)); return { entryId: result.entry?.id ?? null, merged: result.merged };
});
/** „Als eigenes Produkt anlegen“ (nur Sealed); Name, Art, Sprache, Zustand und Menge wahlweise geändert. */
export const pendingAsOwnProductAction = userAction(async (ctx, id: string, input: { name?: string; category?: string; language?: string; condition?: string; quantity?: number } = {}) => {
  const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const result = await pendingAsOwnProduct(ctx, str(id), { ...(i.name !== undefined && { name: str(i.name, 121) }), ...(i.category !== undefined && { category: str(i.category, 60) }),
    ...(i.language !== undefined && { language: str(i.language, 20) }), ...(i.condition !== undefined && { condition: str(i.condition, 20) }),
    ...(i.quantity !== undefined && { quantity: typeof i.quantity === 'number' ? i.quantity : Number.NaN }) });
  return { entryId: result.entry?.id ?? null, ownProductId: result.ownProduct.id };
});
/** „Verwerfen“: die Zeile verschwindet ohne Posten. */
export const discardPendingAction = userAction(async (ctx, id: string) => { await discardPending(ctx, str(id)); return {}; });
