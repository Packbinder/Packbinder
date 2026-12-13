'use server';
import { confirmCorrection } from '@/core/collection/confirm';
import { proposeCorrection, withdrawCorrection } from '@/core/collection/corrections';
import { variantOf } from '@/core/catalog/corrections';
import { userAction } from './action';

// Katalog korrigieren (Spec Katalog korrigieren §3): nur über die Kern-Kommandos und den Action-Wrapper; der Kern prüft Feld, Wert, Grenzen und Rechte.
// Verwerfen und Zurücknehmen der Verwaltung stehen in `admin-actions.ts`.
const text = (value: unknown, max = 200) => (typeof value === 'string' ? value.slice(0, max) : '');

/** Vorschlag an der Katalogzeile; eine Variante trägt keinen Wert. Länge prüft der Kern, damit sein Fehler sichtbar bleibt. */
export const proposeCorrectionAction = userAction(async (ctx, itemId: string, form: FormData) => {
  const field = text(form.get('field'), 80);
  const { proposal } = await proposeCorrection(ctx, { itemId: text(itemId), field, value: variantOf(field) !== null ? 'true' : text(form.get('value'), 1000), note: text(form.get('note'), 1000) || null });
  return { id: proposal.id };
});
export const withdrawCorrectionAction = userAction(async (ctx, id: string) => { await withdrawCorrection(ctx, text(id)); return {}; });
/** Bestätigen unter „Prüfen“; der Kern prüft Regel, Spiel, eigenes Konto und Stundengrenze. */
export const confirmCorrectionAction = userAction(async (ctx, id: string) => confirmCorrection(ctx, text(id)));
