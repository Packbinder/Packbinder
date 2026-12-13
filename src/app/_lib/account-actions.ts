'use server';
import { headers } from 'next/headers';
import { APIError } from 'better-auth/api';
import de from '../../../messages/de.json';
import en from '../../../messages/en.json';
import { deleteOwnAccountWithPassword } from '@/core/auth/account';
import { changePasswordServer } from '@/core/auth/policy';
import { updateAccountProfile } from '@/core/auth/profile';
import { savePriceAlertSettings } from '@/core/pricing/alerts';
import { saveMonthlyReport } from '@/core/pricing/monthly-report';
import { saveValueRules } from '@/core/pricing/value-rules';
import { getRuntime } from '@/core/runtime';
import { discardPhotoRestore } from '@/core/exchange/photos';
import { userAction } from './action';
import { parseMoney } from './collection-view';
import type { ActionResult } from './errors';

const text = (form: FormData, key: string) => { const v = form.get(key); return typeof v === 'string' ? v : ''; };

// „Fotos verwerfen“ nach dem Wiederherstellen (Spec Bilder B4): die Abbildung alt → neu fällt weg.
export const discardPhotoRestoreAction = userAction(async ctx => { discardPhotoRestore(ctx); return {}; });

export const saveAccountProfile = userAction(async (ctx, form: FormData) => {
  // `currencies` (Spec Preise §7.7): `EUR`, `USD` oder `EUR,USD`; fehlt das Feld, bleibt die Wahl.
  const currencies = text(form, 'currencies');
  await updateAccountProfile(ctx, { country: text(form, 'country'), language: text(form, 'language'), ...(currencies && { currencies: currencies.split(',') }) });
  return {};
});

/** Abschnitt „Bewertung“ (Spec Abschlag §3): Felder `condition:<Zustand>` und `language:<Sprache>` in ganzen Prozent; der Kern prüft. */
export const saveValueRulesAction = userAction(async (ctx, form: FormData) => {
  const percents = (prefix: string) => Object.fromEntries([...form.entries()].flatMap(([key, value]) => {
    if (!key.startsWith(prefix)) return [];
    const raw = typeof value === 'string' ? value.trim() : '';
    return [[key.slice(prefix.length), /^\d+$/.test(raw) ? Number(raw) : Number.NaN]];
  }));
  await saveValueRules(ctx, { on: text(form, 'on') === 'true', conditions: percents('condition:'), languages: percents('language:') });
  return {};
});

/** Abschnitt „Preis-Hinweise“ (Spec Preis-Hinweise §1): Schwelle in ganzen Prozent, Mindestbewegung als Betrag; der Kern prüft die Grenzen. */
export const savePriceAlertSettingsAction = userAction(async (ctx, form: FormData) => {
  const percent = text(form, 'percent').trim();
  await savePriceAlertSettings(ctx, { on: text(form, 'on') === 'true', percent: /^\d+$/.test(percent) ? Number(percent) : Number.NaN, minMinor: parseMoney(text(form, 'minMovement'), 'INVALID_ALERT_MIN') ?? Number.NaN });
  return {};
});

/** Abschnitt „Monatsbericht per Mail“ (Spec Monatsbericht §2.1): nur der Schalter; ohne Mailweg der Instanz nur ausschalten. */
export const saveMonthlyReportAction = userAction(async (ctx, form: FormData) => {
  await saveMonthlyReport(ctx, { on: text(form, 'on') === 'true' }, { mail: getRuntime().sendMail !== null });
  return {};
});

// Das Formular hat zwei Passwortfelder; die Meldung gehört an das Feld, das sie betrifft.
const PASSWORD_FIELDS: Record<string, string> = { INVALID_PASSWORD: 'currentPassword', PASSWORD_TOO_SHORT: 'newPassword', PASSWORD_TOO_LONG: 'newPassword' };
const changePasswordAction = userAction(async (_ctx, form: FormData) => {
  await changePasswordServer(await headers(), { currentPassword: text(form, 'currentPassword'), newPassword: text(form, 'newPassword') });
  return {};
});
export async function changePassword(scope: string, form: FormData): Promise<ActionResult<object>> {
  const result = await changePasswordAction(scope, form);
  return result.ok || !PASSWORD_FIELDS[result.code] ? result : { ...result, field: PASSWORD_FIELDS[result.code] };
}

// Bestätigung durch Eintippen (Spec §8.5); das Wort einer der beiden Sprachen, damit ein Sprachwechsel nichts verwirft.
const DELETE_WORDS = [de.settings.dangerWord, en.settings.dangerWord];
export const deleteOwnAccount = userAction(async (ctx, form: FormData) => {
  if (!DELETE_WORDS.includes(text(form, 'confirm').trim())) throw new APIError('BAD_REQUEST', { code: 'CONFIRM_MISMATCH', message: 'CONFIRM_MISMATCH' });
  // Über das Register: alle Nutzertabellen einschließlich der Sitzungen, im Abschnitt mit der Regel „letzter Admin“; vorher das aktuelle Passwort, gedrosselt.
  await deleteOwnAccountWithPassword(ctx, await headers(), text(form, 'password'));
  // Die Sitzung ist mit dem Konto gelöscht; Abmelden entfernt nur noch die Cookies.
  await getRuntime().auth.api.signOut({ headers: await headers() }).catch(() => undefined);
  return {};
});
