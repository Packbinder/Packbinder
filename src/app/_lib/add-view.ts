import type { EntryInput } from '@/core/collection/types';
import { parseMoney } from './collection-view';

/** Neuer Posten aus dem Formular „Eintragen“ (Plan M5, B3): Kaufpreis je Stück in Cent, leer heißt „keiner“. */
export function entryInputFrom(form: FormData): EntryInput {
  const text = (key: string) => { const v = form.get(key); return typeof v === 'string' ? v : ''; };
  const raw = text('quantity').trim();
  const target = text('ownProductId') ? { ownProductId: text('ownProductId') } : { itemId: text('itemId') };
  return {
    ...target, quantity: /^\d+$/.test(raw) ? Number(raw) : Number.NaN, language: text('language'), variant: text('variant') || null,
    condition: text('condition'), purchaseMinor: parseMoney(text('purchasePrice')), purchaseDate: text('purchaseDate') || null, folderId: text('folderId') || null,
    // Ohne Feld die Hauptwährung des Kontos (Kern).
    ...(text('purchaseCurrency') && { purchaseCurrency: text('purchaseCurrency') }),
    // Grading, sobald ein Feld gefüllt ist (Spec Grading §3): Der Kern prüft Paar, Längen und Art, nichts fällt still weg.
    ...((text('gradeCompany') || text('gradeLabel') || text('gradeCert')) && { gradeCompany: text('gradeCompany'), gradeLabel: text('gradeLabel'), gradeCert: text('gradeCert') }),
  };
}
