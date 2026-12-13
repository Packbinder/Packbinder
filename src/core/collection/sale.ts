import { sweepPhotos } from './photos';
import type { UserContext } from '../auth/types';
import { knownCurrencies } from '../pricing/currency';
import { mergeWithTwin } from './commands';
import { redistributeAfterChange } from './distribution';
import { fail, validDate } from './rules';
import * as store from './repo/store';
import { collectionTransaction } from './transaction';
import type { Entry, EntryWrite } from './types';

// Verkaufen mit Gewinn (Spec Verkaufen §1). Ein Verkauf ist ein Posten mit Status `sold` und Verkaufsfeldern; Teilverkauf teilt den
// Posten vorher wie das Öffnen. Alle Kommandos laufen in einer synchronen `BEGIN IMMEDIATE`-Transaktion.
/** Verkaufsfelder aus dem Dialog: Stückpreis brutto (`null`: unbekannt), Währung, Gebühren für den ganzen Verkauf, Plattform, Notiz. */
export type SaleInput = { date: string; priceMinor: number | null; currency: string; feesMinor?: number | null; platform?: string | null; note?: string };
export const SALE_PLATFORM_MAX = 60;
const MAX_MINOR = 10_000_000;

const amount = (value: number | null | undefined, code: string): number | null => {
  if (value == null) return null;
  if (!Number.isInteger(value) || value < 0 || value > MAX_MINOR) fail(code);
  return value;
};
/** Prüft die Eingaben und liefert die Spalten des Verkaufs; Datum JJJJ-MM-TT, höchstens morgen (wie das Kaufdatum). */
function saleFields(sale: SaleInput): Pick<EntryWrite, 'statusAt' | 'saleMinor' | 'saleCurrency' | 'saleFeesMinor' | 'salePlatform' | 'note'> {
  if (!sale || typeof sale.date !== 'string') fail('INVALID_SALE_DATE');
  validDate(sale.date, new Date(), true, 'INVALID_SALE_DATE');
  const saleMinor = amount(sale.priceMinor, 'INVALID_SALE_PRICE'); const saleFeesMinor = amount(sale.feesMinor, 'INVALID_SALE_FEES');
  if (!knownCurrencies().includes(sale.currency)) fail('INVALID_CURRENCY');
  if (sale.platform != null && (typeof sale.platform !== 'string' || sale.platform.trim().length > SALE_PLATFORM_MAX)) fail('INVALID_PLATFORM');
  if (sale.note !== undefined && (typeof sale.note !== 'string' || sale.note.length > 500)) fail('INVALID_NOTE');
  return { statusAt: sale.date, saleMinor, saleCurrency: sale.currency, saleFeesMinor, salePlatform: sale.platform?.trim() || null, ...(sale.note !== undefined && { note: sale.note }) };
}
const NO_SALE = { saleMinor: null, saleCurrency: null, saleFeesMinor: null, salePlatform: null } as const;

/**
 * Verkauft `quantity` Stück eines aktiven eigenen Postens (Karte oder Sealed). Bei weniger als der ganzen Menge wird geteilt: die
 * verkauften Stück kommen in eine neue Zeile mit den Verkaufsfeldern, der Rest bleibt aktiv; Einstand je Stück und Besitz bleiben gleich.
 * Gebühren gehören nur dem verkauften Teil. Inhalt einer Öffnung behält seinen Einstand danach eingefroren (`distribution.ts`).
 */
export async function sellEntry(ctx: UserContext, entryId: string, quantity: number, sale: SaleInput): Promise<Entry> {
  const fields = saleFields(sale);
  return collectionTransaction(ctx, scoped => {
    const row = store.entry(scoped, entryId); if (!row) fail('NOT_FOUND');
    if (row.status !== 'active') fail('ENTRY_NOT_ACTIVE');
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > row.quantity) fail('INVALID_QUANTITY');
    const patch = { status: 'sold' as const, ...fields };
    return quantity === row.quantity ? store.changeEntry(scoped, entryId, patch)! : store.splitEntry(scoped, entryId, quantity, patch)!;
  });
}
/** „Verkauf bearbeiten“: Preis, Währung, Gebühren, Plattform, Datum und Notiz eines eigenen verkauften Postens (auch importierter). */
export async function updateSale(ctx: UserContext, entryId: string, sale: SaleInput): Promise<Entry> {
  const fields = saleFields(sale);
  return collectionTransaction(ctx, scoped => {
    const row = store.entry(scoped, entryId); if (!row) fail('NOT_FOUND');
    if (row.status !== 'sold') fail('NOT_SOLD');
    return store.changeEntry(scoped, entryId, fields)!;
  });
}
/**
 * „Doch nicht verkauft“: der Posten wird wieder aktiv ohne Verkaufsfelder und mit einem gleichen aktiven Posten zusammengeführt (etwa dem
 * Rest beim Teilen). Inhalt einer Öffnung gibt seinen Einstand der Verteilung zurück. Liefert den aktiven Posten.
 */
export async function unsellEntry(ctx: UserContext, entryId: string): Promise<Entry> {
  const entry = collectionTransaction(ctx, scoped => {
    const row = store.entry(scoped, entryId); if (!row) fail('NOT_FOUND');
    if (row.status !== 'sold') fail('NOT_SOLD');
    const back = mergeWithTwin(scoped, store.changeEntry(scoped, entryId, { status: 'active', statusAt: null, ...NO_SALE })!);
    if (back.openedFromEntryId) redistributeAfterChange(scoped, back);
    return store.entry(scoped, back.id) ?? back;
  });
  // Ein zusammengelegter Posten nimmt sein Foto mit (Spec Bilder B4).
  await sweepPhotos(ctx);
  return entry;
}

/** Erlös und Gewinn eines verkauften Postens (Spec Verkaufen §2); `null` heißt unbekannt, nie 0. */
export type SaleResult = { revenueMinor: number | null; currency: string | null; costMinor: number | null; profitMinor: number | null };
/**
 * Erlös = Verkaufspreis × Stück − Gebühren (fehlende Gebühren: keine), in der Verkaufswährung; Einstand = Kaufpreis × Stück in der
 * Kaufpreiswährung. Gewinn nur bei gleicher Währung und bekanntem Einstand; umgerechnet wird nie.
 */
export function saleResult(e: Pick<Entry, 'quantity' | 'purchaseMinor' | 'purchaseCurrency' | 'saleMinor' | 'saleCurrency' | 'saleFeesMinor'>): SaleResult {
  const revenueMinor = e.saleMinor === null ? null : e.saleMinor * e.quantity - (e.saleFeesMinor ?? 0);
  const costMinor = e.purchaseMinor === null ? null : e.purchaseMinor * e.quantity;
  const currency = revenueMinor === null ? null : e.saleCurrency;
  return { revenueMinor, currency, costMinor, profitMinor: revenueMinor !== null && costMinor !== null && currency === e.purchaseCurrency ? revenueMinor - costMinor : null };
}
