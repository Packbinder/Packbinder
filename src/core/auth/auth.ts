import { passkey as passkeyPlugin } from '@better-auth/passkey';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { nextCookies } from 'better-auth/next-js';
import { createTranslator } from 'next-intl';
import de from '../../../messages/de.json';
import en from '../../../messages/en.json';
import { routing, type Locale } from '../../i18n/routing';
import type { Config } from '../config';
import type { Db } from '../db/client';
import * as authSchema from '../db/schema/auth';
import type { SendMail } from '../mail/types';
import { withBusyErrors } from './busy';
import { currentStore, inCritical } from './critical';
import { apiError } from './errors';
import { emailAndPasswordOptions, userAdditionalFields } from './fields';
import { verificationMail } from './email-verification';
import { registrationHooks } from './policy';
import { DEVICE_COOKIE, DEVICE_COOKIE_MAX_AGE_S, newDeviceCookie } from './sign-in-limit';

const SECTION_PATHS = new Set(['/sign-up/email', '/sign-in/email', '/reset-password', '/change-password', '/set-password', '/passkey/verify-authentication', '/passkey/verify-registration', '/passkey/delete-passkey']);

const MESSAGES = { de, en };

/**
 * Better-Auth-Endpunkte, die über HTTP erreichbar sind, mit ihrer Methode (#104). Nur diese benutzt die App; die Route antwortet auf jeden
 * anderen Pfad mit 404, auch auf Pfade mit Parameter. Zusätzlich schaltet `disabledPaths` die übrigen bekannten Endpunkte ab. Das Gate in
 * `endpoints.test.ts` verlangt, dass jeder Pfad aus `auth.api` in genau einer der beiden Listen steht: Ein Update öffnet keinen neuen still.
 */
export const AUTH_HTTP_ENDPOINTS: Readonly<Record<string, 'GET' | 'POST'>> = {
  '/get-session': 'GET', '/sign-up/email': 'POST', '/sign-in/email': 'POST', '/sign-out': 'POST',
  '/request-password-reset': 'POST', '/reset-password': 'POST', '/change-password': 'POST',
};
export const AUTH_DISABLED_PATHS: readonly string[] = [
  '/passkey/generate-register-options', '/passkey/generate-authenticate-options', '/passkey/verify-registration', '/passkey/verify-authentication', '/passkey/list-user-passkeys', '/passkey/delete-passkey', '/passkey/update-passkey',
  '/verify-password', '/sign-in/social', '/callback/:id', '/verify-email', '/send-verification-email', '/change-email', '/update-session',
  '/update-user', '/delete-user', '/delete-user/callback', '/reset-password/:token', '/list-sessions', '/revoke-session', '/revoke-sessions',
  '/revoke-other-sessions', '/link-social', '/list-accounts', '/unlink-account', '/refresh-token', '/get-access-token', '/account-info', '/ok', '/error',
];

// Mail in der Sprache des Kontos, Texte aus messages/ (Plan M5, A1). Der Link führt direkt auf die Seite in dieser Sprache.
// Security-Check TCG-5: Der Versand wird nur angestoßen, nicht abgewartet; sonst verriete die Antwortzeit, ob es das Konto gibt. Ein Fehler
// ändert die Antwort nicht. Je Konto höchstens drei angestoßene Mails je Stunde, gezählt im Speicher (Zeitstempel je Konto-ID, beim Zugriff
// ausgedünnt): Better Auth löscht die Zeile in `verification` beim Benutzen des Tokens, sie taugt nicht zum Zählen. Ein Prozess unter der
// Instanzsperre; ein Neustart setzt den Zähler zurück. An `globalThis`, weil Next.js API-Routen und Server Actions getrennt bündelt.
const RESET_MAILS_PER_HOUR = 3; const HOUR_MS = 3_600_000;
const resetMailsKey = Symbol.for('packbinder.auth.reset-mails');
const resetMailState = globalThis as typeof globalThis & { [resetMailsKey]?: Map<string, number[]> };
/** Zählt eine Reset-Mail für das Konto, wenn es in der letzten Stunde weniger als drei waren; sonst `false`. */
function takeResetMail(userId: string, now = Date.now()): boolean {
  const sent = resetMailState[resetMailsKey] ??= new Map<string, number[]>();
  for (const [id, times] of sent) { const fresh = times.filter(t => t > now - HOUR_MS); if (fresh.length) sent.set(id, fresh); else sent.delete(id); }
  const times = sent.get(userId) ?? [];
  if (times.length >= RESET_MAILS_PER_HOUR) return false;
  sent.set(userId, [...times, now]); return true;
}
function resetMail(sendMail: SendMail, baseUrl: string) {
  return async ({ user, token }: { user: { id: string; email: string; locale?: unknown }; token: string }) => {
    if (!takeResetMail(user.id)) return;
    const locale: Locale = user.locale === 'en' ? 'en' : 'de';
    const t = createTranslator({ locale, messages: MESSAGES[locale], namespace: 'mail' });
    const url = new URL(`/${locale}${routing.pathnames['/reset-password'][locale]}`, baseUrl);
    url.searchParams.set('token', token);
    void sendMail({ to: user.email, subject: t('resetSubject'), text: t('resetBody', { url: url.href }) })
      .catch((error: unknown) => console.warn(`Packbinder: Reset-Mail nicht versendet (${error instanceof Error ? error.message : 'unbekannter Fehler'})`));
  };
}

/**
 * Name eines Kontos: 1–120 Zeichen, gespeichert getrimmt, dieselbe Grenze wie der Export (`exchange/format.ts`, Codeprüfung
 * 02.11.2026; Gegenlesen PR #78: ungetrimmt gespeichert passte er nicht mehr in den Export). Liefert den getrimmten Namen.
 */
const ACCOUNT_NAME_MAX = 120;
function checkName(data: { name?: unknown }): string | undefined {
  if (!('name' in data) || data.name === undefined) return undefined;
  const name = typeof data.name === 'string' ? data.name.trim() : '';
  if (!name || name.length > ACCOUNT_NAME_MAX) throw apiError('INVALID_NAME');
  return name;
}

export function createAuth(opts: { db: Db; config: Config; secret: string; sendMail: SendMail | null }) {
  const registration = registrationHooks(opts.db, opts.config);
  return betterAuth({
    database: withBusyErrors(drizzleAdapter(opts.db, { provider: 'sqlite', schema: authSchema })),
    emailAndPassword: {
      ...emailAndPasswordOptions,
      ...(opts.sendMail ? { sendResetPassword: resetMail(opts.sendMail, opts.config.baseUrl) } : {}),
    },
    emailVerification: { sendOnSignUp: true, sendOnSignIn: true, expiresIn: 86400, autoSignInAfterVerification: false,
      ...(opts.sendMail ? { sendVerificationEmail: verificationMail(opts.db, opts.sendMail, opts.config.baseUrl) } : {}),
    },
    secret: opts.secret,
    disabledPaths: [...AUTH_DISABLED_PATHS],
    baseURL: opts.config.baseUrl,
    user: { additionalFields: userAdditionalFields },
    ...(opts.config.trustedIpHeader ? { advanced: { ipAddress: { ipAddressHeaders: [opts.config.trustedIpHeader] } } } : {}),
    // Setzt die Cookies aus Server Actions (Anmeldung, Registrierung, Abmelden); außerhalb von Next.js ohne Wirkung.
    session: { freshAge: 600 },
    plugins: [passkeyPlugin({ rpID: new URL(opts.config.baseUrl).hostname, rpName: 'Packbinder', origin: new URL(opts.config.baseUrl).origin, authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      registration: { afterVerification: async ({ verification, user }) => {
        if (!verification.registrationInfo?.userVerified) throw apiError('PASSKEY_FAILED');
        const n = opts.db.$client.prepare('SELECT count(*) AS n FROM passkey WHERE user_id = ?').get(user.id) as { n: number };
        if (n.n >= 10) throw apiError('PASSKEY_LIMIT');
      } },
      authentication: { afterVerification: async ({ verification }) => {
        if (!verification.authenticationInfo.userVerified) throw apiError('PASSKEY_FAILED');
      } },
    }), nextCookies()],
    hooks: {
      before: createAuthMiddleware(async ctx => {
        // Anmeldung und jeder Passwortwechsel nur im Abschnitt, über HTTP wie über auth.api.
        if (SECTION_PATHS.has(ctx.path) && !inCritical()) throw apiError('FORBIDDEN');
        // SQLite kann Better Auths asynchrone Adapter-Transaktion nicht ausführen. Beim Reset daher nach dem Hashen
        // alle Änderungen synchron atomar schreiben; HTTP und auth.api laufen durch denselben Hook.
        if (ctx.path === '/reset-password') {
          const token = ctx.body?.token || ctx.query?.token;
          const password = ctx.body?.newPassword;
          const invalid = (code: string) => APIError.from('BAD_REQUEST', { code, message: code });
          if (typeof token !== 'string' || !token || typeof password !== 'string') throw invalid('INVALID_TOKEN');
          if (password.length < ctx.context.password.config.minPasswordLength) throw invalid('PASSWORD_TOO_SHORT');
          if (password.length > ctx.context.password.config.maxPasswordLength) throw invalid('PASSWORD_TOO_LONG');
          const value = await ctx.context.internalAdapter.findVerificationValue(`reset-password:${token}`);
          if (!value || value.expiresAt.getTime() <= Date.now()) throw invalid('INVALID_TOKEN');
          const hash = await ctx.context.password.hash(password);
          opts.db.$client.transaction(() => {
            const current = opts.db.$client.prepare('SELECT value FROM verification WHERE id = ? AND expires_at > ?').get(value.id, Date.now()) as { value: string } | undefined;
            if (!current || current.value !== value.value) throw invalid('INVALID_TOKEN');
            const changed = opts.db.$client.prepare("UPDATE account SET password = ?, updated_at = ? WHERE user_id = ? AND provider_id = 'credential'").run(hash, Date.now(), current.value).changes;
            if (changed !== 1) throw invalid('USER_NOT_FOUND');
            opts.db.$client.prepare('DELETE FROM session WHERE user_id = ?').run(current.value);
            opts.db.$client.prepare('DELETE FROM passkey WHERE user_id = ?').run(current.value);
            opts.db.$client.prepare('DELETE FROM verification WHERE id = ?').run(value.id);
          }).immediate();
          return ctx.json({ status: true });
        }
        // Vor Better Auths Suche nach der Adresse: Geschlossen verrät die Antwort nicht, ob es das Konto gibt (TCG-1). Im Abschnitt, HTTP wie Server Action.
        // Der Einrichtungscode (Spec Erster Start §2) auch hier: einen Fehler aus dem Hook `user.create.before` beantwortet Better Auth mit einer
        // Schein-Registrierung ohne Konto, hier kommt der Code als Fehler an. Verbindlich bleibt der Hook.
        if (ctx.path === '/sign-up/email') {
          const store = currentStore();
          if (store) registration.refuseWithoutSetupCode(store.public, store.setupCode);
          await registration.refuseIfClosed();
          const name = checkName(ctx.body ?? {});
          return { context: { body: { ...ctx.body, name, image: null } } };
        }
        // Der eigene Passwortwechsel beendet immer alle anderen Sitzungen, egal was der Client schickt.
        if (ctx.path === '/change-password') return { context: { body: { ...ctx.body, revokeOtherSessions: true } } };
      }),
      // Geräte-Cookie nach erfolgreicher Anmeldung, HTTP wie Server Action (`sign-in-limit.ts`); `nextCookies` läuft danach und übernimmt ihn.
      after: createAuthMiddleware(async ctx => {
        const session = ctx.context.newSession;
        if (!['/sign-in/email', '/passkey/verify-authentication'].includes(ctx.path) || !session) return;
        const { name, attributes } = ctx.context.createAuthCookie(DEVICE_COOKIE, { maxAge: DEVICE_COOKIE_MAX_AGE_S });
        ctx.setCookie(name, newDeviceCookie(ctx.context.secret, session.user.email), attributes);
      }),
    },
    databaseHooks: {
      user: {
        create: {
          before: async user => {
            const name = checkName(user);
            await registration.before();
            // Ein Bild nimmt die App nicht an (#104): `image` aus dem Inhalt der Registrierung wird verworfen.
            const first = !(opts.db.$client.prepare('SELECT 1 FROM user LIMIT 1').get());
            return { data: { ...user, emailVerified: first, email: user.email.toLowerCase(), image: null, ...(name !== undefined && { name }) } };
          },
          after: async user => { await registration.after(user.id); },
        },
        // Auch der offene Weg `update-user`: ein Name über der Grenze machte den Export des Kontos unbrauchbar.
        // `image` verwirft die App auch hier (#104).
        update: {
          before: async data => {
            const name = checkName(data);
            const patch = { ...(name !== undefined && { name }), ...('image' in data && { image: null }) };
            return Object.keys(patch).length ? { data: { ...data, ...patch } } : undefined;
          },
        },
      },
      session: {
        create: {
          // Sitzungen entstehen nur im Abschnitt: keine Anmeldung überholt einen Passwortwechsel.
          before: async session => {
            if (!inCritical()) throw apiError('FORBIDDEN');
            const user = opts.db.$client.prepare('SELECT email_verified FROM user WHERE id = ?').get(session.userId) as { email_verified: number } | undefined;
            if (!user?.email_verified) throw APIError.from('FORBIDDEN', { code: 'EMAIL_NOT_VERIFIED', message: 'EMAIL_NOT_VERIFIED' });
          },
        },
      },
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;
