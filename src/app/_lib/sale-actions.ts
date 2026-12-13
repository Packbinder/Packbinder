'use server';
import { sellEntry, unsellEntry, updateSale } from '@/core/collection/sale';
import { userAction } from './action';
import { saleFromForm } from './collection-view';

// Verkaufen mit Gewinn (Spec Verkaufen §1): nur über die Kern-Kommandos und den Action-Wrapper; der Kern prüft Konto, Status und Grenzen.
const str = (value: unknown) => (typeof value === 'string' ? value.slice(0, 200) : '');
const quantity = (form: FormData) => { const raw = String(form.get('quantity') ?? '').trim(); return /^\d+$/.test(raw) ? Number(raw) : Number.NaN; };

/** „Verkaufen“: Stückzahl (bei Menge 1 ohne Feld: 1), Datum, Preis je Stück, Währung, Gebühren, Plattform, Notiz. */
export const sellEntryAction = userAction(async (ctx, entryId: string, form: FormData) =>
  ({ id: (await sellEntry(ctx, str(entryId), form.has('quantity') ? quantity(form) : 1, saleFromForm(form))).id }));
/** „Verkauf bearbeiten“ an einem verkauften Posten. */
export const updateSaleAction = userAction(async (ctx, entryId: string, form: FormData) => { await updateSale(ctx, str(entryId), saleFromForm(form)); return {}; });
/** „Doch nicht verkauft“ mit Rückfrage; liefert den wieder aktiven Posten. */
export const unsellEntryAction = userAction(async (ctx, entryId: string) => ({ id: (await unsellEntry(ctx, str(entryId))).id }));
