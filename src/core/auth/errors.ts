import { APIError } from 'better-auth/api';

const errors = {
  PASSKEY_FAILED: ['BAD_REQUEST', 'Passkey konnte nicht geprüft werden'],
  PASSKEY_LIMIT: ['BAD_REQUEST', 'Höchstens zehn Passkeys je Konto'],
  SESSION_NOT_FRESH: ['FORBIDDEN', 'Bitte erneut anmelden'],
  REGISTRATION_CLOSED: ['FORBIDDEN', 'Die Registrierung ist geschlossen'],
  SETUP_CODE_INVALID: ['FORBIDDEN', 'Der Einrichtungscode stimmt nicht'],
  SIGNUP_LIMIT: ['TOO_MANY_REQUESTS', 'Zu viele Registrierungen in der letzten Stunde, bitte später erneut versuchen'],
  SIGN_IN_LIMIT: ['TOO_MANY_REQUESTS', 'Zu viele Fehlversuche bei der Anmeldung, bitte später erneut versuchen'],
  INVALID_PASSWORD: ['BAD_REQUEST', 'Das Passwort stimmt nicht'],
  LAST_ADMIN: ['CONFLICT', 'Die Instanz braucht mindestens einen Admin'],
  ADMIN_DELETE_SELF: ['BAD_REQUEST', 'Das eigene Konto nur in den Einstellungen löschen'],
  FORBIDDEN: ['FORBIDDEN', 'Keine Berechtigung'],
  INVALID_NAME: ['BAD_REQUEST', 'Name fehlt oder ist länger als 120 Zeichen'],
  UNAUTHORIZED: ['UNAUTHORIZED', 'Nicht angemeldet'],
  USER_NOT_FOUND: ['NOT_FOUND', 'Konto nicht gefunden'],
  MAIL_REQUIRED: ['BAD_REQUEST', 'Registrierung braucht Mailversand'],
  MAIL_NOT_CONFIGURED: ['BAD_REQUEST', 'Kein Mailversand eingerichtet'],
  MAIL_FAILED: ['BAD_GATEWAY', 'Mailversand fehlgeschlagen'],
} as const;

export type ErrorCode = keyof typeof errors;

export function apiError(code: ErrorCode): APIError {
  const [status, message] = errors[code];
  return APIError.from(status, { code, message });
}
