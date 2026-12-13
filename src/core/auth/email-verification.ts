import { randomBytes } from 'node:crypto';
import { createTranslator } from 'next-intl';
import de from '../../../messages/de.json';
import en from '../../../messages/en.json';
import { routing } from '../../i18n/routing';
import type { Db } from '../db/client';
import type { SendMail } from '../mail/types';

const HOUR = 3_600_000;
export const UNVERIFIED_ACCOUNT_MAX_AGE_MS = 7 * 86400000;
const key = Symbol.for('packbinder.auth.verification-mails');
const state = globalThis as typeof globalThis & { [key]?: Map<string, number[]> };
/** Eigene, an die Konto-ID gebundene Einmaltoken; Better Auths JWT wird nie verschickt. */
export function verificationMail(db: Db, sendMail: SendMail, baseUrl: string) {
  return async ({ user }: { user: { id: string; email: string; locale?: unknown } }) => {
    const account = db.$client.prepare('SELECT email_verified, created_at FROM user WHERE id = ?').get(user.id) as { email_verified: number; created_at: number } | undefined;
    const now = Date.now();
    if (!account || account.email_verified || account.created_at < now - UNVERIFIED_ACCOUNT_MAX_AGE_MS) return;
    const sent = state[key] ??= new Map<string, number[]>();
    for (const [id, times] of sent) { const fresh = times.filter(t => t > now - HOUR); if (fresh.length) sent.set(id, fresh); else sent.delete(id); }
    const times = sent.get(user.id) ?? [];
    if (times.length >= 3) return;
    const token = randomBytes(32).toString('base64url');
    db.$client.prepare('INSERT INTO verification (id, identifier, value, expires_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(randomBytes(16).toString('hex'), `verify-email:${token}`, user.id, now + 24 * HOUR, now, now);
    sent.set(user.id, [...times, now]);
    const locale = user.locale === 'en' ? 'en' : 'de';
    const t = createTranslator({ locale, messages: locale === 'en' ? en : de, namespace: 'mail' });
    const url = new URL(`/${locale}${routing.pathnames['/verify'][locale]}`, baseUrl); url.searchParams.set('token', token);
    void sendMail({ to: user.email, subject: t('verifySubject'), text: t('verifyBody', { url: url.href }) })
      .catch(() => console.warn('Packbinder: Bestätigungsmail nicht versendet'));
  };
}

/** Bestätigt ausschließlich das im Einmaltoken gebundene Konto, atomar ohne Anmeldung. */
export function confirmEmail(db: Db, token: string): boolean {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return false;
  return db.$client.transaction(() => {
    const row = db.$client.prepare('SELECT id, value FROM verification WHERE identifier = ? AND expires_at > ?').get(`verify-email:${token}`, Date.now()) as { id: string; value: string } | undefined;
    if (!row) return false;
    const changed = db.$client.prepare('UPDATE user SET email_verified = 1, updated_at = ? WHERE id = ? AND email_verified = 0').run(Date.now(), row.value).changes;
    db.$client.prepare('DELETE FROM verification WHERE id = ?').run(row.id);
    return changed === 1;
  }).immediate();
}
