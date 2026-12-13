import { BASE_ERROR_CODES } from 'better-auth';
import { APIError } from 'better-auth/api';
import { isDatabaseBusy } from '@/core/db/errors';

/** Antwort einer Server Action: Daten oder ein Code; die Oberfläche zeigt `t('errors.<code>')`, Rückfall `errors.unknown`. */
export type ActionFailure = { ok: false; code: string; field?: string; details?: Record<string, unknown> };
export type ActionResult<T> = { ok: true; data: T } | ActionFailure;

// Alle Codes von Better Auth, abgeleitet aus dessen Tabelle: ein neuer Code ohne Meldung macht den Sammeltest rot.
export const AUTH_FLOW_CODES = Object.keys(BASE_ERROR_CODES);
// Codes, die erst die Oberfläche selbst vergibt (Upload-Vertrag, Rückfall).
export const WRAPPER_CODES = ['unknown', 'UNAUTHORIZED', 'ACCOUNT_CHANGED', 'FORBIDDEN', 'FORBIDDEN_ORIGIN', 'TOO_LARGE', 'INVALID_COUNTRY', 'CONFIRM_MISMATCH', 'OPENING_TOO_MANY_LINES', 'CSV_NO_FILE'] as const;

/** Code → Formularfeld, an dem die Meldung steht. */
export const ERROR_FIELDS: Record<string, string> = {
  INVALID_QUANTITY: 'quantity', INVALID_PRICE: 'purchasePrice', INVALID_DATE: 'purchaseDate', INVALID_NAME: 'name',
  INVALID_NOTE: 'note', INVALID_WISH_NOTE: 'note', INVALID_URL: 'url', INVALID_VARIANT: 'variant', INVALID_CONDITION: 'condition',
  INVALID_LANGUAGE: 'language', INVALID_CATEGORY: 'category', UNKNOWN_GAME: 'gameId', FOLDER_EXISTS: 'name',
  INVALID_COUNTRY: 'country', INVALID_EMAIL: 'email', USER_ALREADY_EXISTS: 'email', USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: 'email',
  PASSWORD_TOO_SHORT: 'password', PASSWORD_TOO_LONG: 'password', INVALID_PASSWORD: 'password', CONFIRM_MISMATCH: 'confirm', SETUP_CODE_INVALID: 'setupCode',
  INVALID_TITLE: 'title', INVALID_IDEA_TEXT: 'body',
  INVALID_GRADE: 'gradeLabel', INVALID_GRADE_COMPANY: 'gradeCompany', INVALID_GRADE_LABEL: 'gradeLabel', INVALID_GRADE_CERT: 'gradeCert',
  INVALID_ALERT_PERCENT: 'percent', INVALID_ALERT_MIN: 'minMovement', INVALID_TARGET: 'targetPrice',
  INVALID_SALE_DATE: 'saleDate', INVALID_SALE_PRICE: 'salePrice', INVALID_SALE_FEES: 'saleFees', INVALID_PLATFORM: 'salePlatform',
};
/** Freigabeliste: nur diese Angaben eines Fehlers gehen an die Oberfläche. */
export const ERROR_DETAILS: Record<string, readonly string[]> = { IDENTITY_TAKEN: ['itemId'], PACKAGE_OLDER: ['games'] };

const CODE = /^[A-Z][A-Z0-9_]*$/;

/**
 * Code eines Kern- oder Better-Auth-Fehlers (APIError), sonst null. Nach Form geprüft statt mit instanceof: im
 * Server-Bundle von Next.js kann die Klasse aus einem anderen Modul-Exemplar stammen.
 */
export function errorCode(error: unknown): string | null {
  if (!(error instanceof APIError) && !(error instanceof Error && error.name === 'APIError')) return null;
  const code = (error as { body?: { code?: unknown } }).body?.code;
  return typeof code === 'string' && CODE.test(code) ? code : null;
}

/** Bildet jeden Fehler auf einen Code ab. Kein Fehlertext und kein Stacktrace verlässt den Server. */
export function toFailure(error: unknown): ActionFailure {
  if (isDatabaseBusy(error)) return { ok: false, code: 'DB_BUSY' };
  const code = errorCode(error);
  const body = (error as { body?: Record<string, unknown> } | null | undefined)?.body;
  if (!code) {
    console.error(error);
    return { ok: false, code: 'unknown' };
  }
  const failure: ActionFailure = { ok: false, code };
  if (ERROR_FIELDS[code]) failure.field = ERROR_FIELDS[code];
  const allowed = ERROR_DETAILS[code]?.filter(key => body && key in body);
  if (allowed?.length) failure.details = Object.fromEntries(allowed.map(key => [key, body![key]]));
  return failure;
}
