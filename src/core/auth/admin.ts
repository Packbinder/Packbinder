import { removeAccountPhotos } from '../collection/photos';
import { smtpServer } from '../config';
import type { Db } from '../db/client';
import { APIError } from 'better-auth/api';
import { createTranslator } from 'next-intl';
import de from '../../../messages/de.json';
import en from '../../../messages/en.json';
import { MailError } from '../mail/mail';
import { getRuntime } from '../runtime';
import { deleteUserChecked } from './account';
import { withCritical } from './critical';
import { apiError } from './errors';
import type { UserContext } from './types';

// Die Rolle aus dem Kontext allein reicht nicht: sie kann seit der Anmeldung entzogen worden sein.
export function assertAdmin(db: Db, ctx: UserContext): void {
  if (ctx.role !== 'admin') throw apiError('FORBIDDEN');
  const row = db.$client.prepare('SELECT role FROM user WHERE id = ?').get(ctx.userId) as { role: string } | undefined;
  if (row?.role !== 'admin') throw apiError('FORBIDDEN');
}

// Bleibt ohne dieses Konto noch ein Admin? Nur innerhalb einer synchronen Transaktion aufrufen.
export function assertOtherAdmin(db: Db, userId: string): void {
  const others = (db.$client.prepare("SELECT count(*) AS n FROM user WHERE role = 'admin' AND id <> ?").get(userId) as { n: number }).n;
  if (others === 0) throw apiError('LAST_ADMIN');
}

export async function setRole(admin: UserContext, userId: string, role: 'admin' | 'user'): Promise<void> {
  const { db } = getRuntime();
  await withCritical(async () => {
    db.$client.transaction(() => {
      assertAdmin(db, admin);
      const target = db.$client.prepare('SELECT role FROM user WHERE id = ?').get(userId) as { role: string } | undefined;
      if (!target) throw apiError('USER_NOT_FOUND');
      if (role === 'user' && target.role === 'admin') assertOtherAdmin(db, userId);
      db.$client.prepare('UPDATE user SET role = ?, updated_at = ? WHERE id = ?').run(role, Date.now(), userId);
    }).immediate();
  });
}

export async function deleteUserAsAdmin(admin: UserContext, userId: string): Promise<{ deletedRows: Record<string, number> }> {
  const { db } = getRuntime();
  const result = await withCritical(async () => db.$client.transaction(() => {
    assertAdmin(db, admin);
    // Das eigene Konto nur über die Einstellungen mit Passwort (`deleteOwnAccountWithPassword`), nie über die Verwaltung (Gegenlesen PR #98).
    if (userId === admin.userId) throw apiError('ADMIN_DELETE_SELF');
    return { deletedRows: deleteUserChecked(db, userId) };
  }).immediate());
  await removeAccountPhotos(userId);
  return result;
}

export async function setPasswordAsAdmin(admin: UserContext, userId: string, newPassword: string): Promise<void> {
  const { db, auth } = getRuntime();
  const ctx = await auth.$context;
  await withCritical(async () => {
    assertAdmin(db, admin);
    const credential = db.$client.prepare("SELECT password FROM account WHERE user_id = ? AND provider_id = 'credential'").get(userId) as { password: string | null } | undefined;
    if (!credential) throw apiError('USER_NOT_FOUND');
    // Dieselben Grenzen und Codes wie der reguläre Endpunkt.
    const { minPasswordLength, maxPasswordLength } = ctx.password.config;
    if (newPassword.length < minPasswordLength) throw APIError.from('BAD_REQUEST', { code: 'PASSWORD_TOO_SHORT', message: 'Password too short' });
    if (newPassword.length > maxPasswordLength) throw APIError.from('BAD_REQUEST', { code: 'PASSWORD_TOO_LONG', message: 'Password too long' });
    const hash = await ctx.password.hash(newPassword);
    db.$client.transaction(() => {
      db.$client.prepare("UPDATE account SET password = ?, updated_at = ? WHERE user_id = ? AND provider_id = 'credential'").run(hash, Date.now(), userId);
      db.$client.prepare('DELETE FROM session WHERE user_id = ?').run(userId);
      db.$client.prepare('DELETE FROM passkey WHERE user_id = ?').run(userId);
    }).immediate();
  });
}

export type UserSummary = { id: string; email: string; name: string; role: 'admin' | 'user'; country: string; locale: string; createdAt: number };

export async function listUsers(admin: UserContext): Promise<UserSummary[]> {
  const { db } = getRuntime();
  assertAdmin(db, admin);
  return db.$client.prepare(
    "SELECT id, email, name, CASE role WHEN 'admin' THEN 'admin' ELSE 'user' END AS role, country, coalesce(locale, 'de') AS locale, created_at AS createdAt FROM user ORDER BY created_at, email",
  ).all() as UserSummary[];
}

export type MailStatus = { transport: 'resend' | 'smtp' | null; server: string | null };
/** Mail-Zugang (Plan M5 C2, Spec SMTP §2.3): welcher Mailweg gilt, bei SMTP mit Host und Port; Zugangsdaten bleiben in der Umgebung. */
export function mailStatus(): MailStatus {
  const { sendMail, config } = getRuntime();
  if (!sendMail) return { transport: null, server: null };
  return config.smtp ? { transport: 'smtp', server: smtpServer(config.smtp) } : { transport: 'resend', server: null };
}

/** Testmail an das eigene Admin-Konto, in dessen Sprache. Fehler ohne Einzelheiten des Anbieters. */
export async function sendTestMail(admin: UserContext): Promise<void> {
  const { db, sendMail } = getRuntime();
  assertAdmin(db, admin);
  const account = db.$client.prepare('SELECT email, locale FROM user WHERE id = ?').get(admin.userId) as { email: string; locale: string | null } | undefined;
  if (!account) throw apiError('USER_NOT_FOUND');
  if (!sendMail) throw apiError('MAIL_NOT_CONFIGURED');
  const locale = account.locale === 'en' ? 'en' : 'de';
  const t = createTranslator({ locale, messages: { de, en }[locale], namespace: 'mail' });
  try {
    await sendMail({ to: account.email, subject: t('testSubject'), text: t('testBody') });
  } catch (error) {
    if (error instanceof MailError) throw apiError('MAIL_FAILED');
    throw error;
  }
}
