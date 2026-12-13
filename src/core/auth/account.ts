import type { Db } from '../db/client';
import { getRuntime } from '../runtime';
import { userTables } from '../userdata/registry';
import { removeAccountPhotos } from '../collection/photos';
import { assertOtherAdmin } from './admin';
import { withCritical } from './critical';
import { limitSignIn } from './sign-in-limit';
import { apiError } from './errors';
import type { UserContext } from './types';

const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;

// Löscht alle Zeilen des Nutzers in allen registrierten Nutzertabellen, in deleteOrder, `user` zuletzt.
// Nur innerhalb einer synchronen Transaktion aufrufen.
export function deleteUserRows(db: Db, userId: string): Record<string, number> {
  const deletedRows: Record<string, number> = {};
  for (const t of userTables()) {
    const column = 'column' in t.match ? t.match.column : 'value';
    if ('verificationValue' in t.match) {
      deletedRows[t.table] = db.$client.prepare("DELETE FROM verification WHERE value = ? OR CASE WHEN json_valid(value) THEN json_extract(value, '$.userData.id') = ? ELSE 0 END").run(userId, userId).changes;
      continue;
    }
    deletedRows[t.table] = db.$client.prepare(`DELETE FROM ${quote(t.table)} WHERE ${quote(column)} = ?`).run(userId).changes;
  }
  return deletedRows;
}

// Prüfung „bleibt ein Admin" und Löschen in einer Transaktion, im prozessweiten Abschnitt.
export function deleteUserChecked(db: Db, userId: string): Record<string, number> {
  return db.$client.transaction(() => {
    const target = db.$client.prepare('SELECT role FROM user WHERE id = ?').get(userId) as { role: string } | undefined;
    if (!target) throw apiError('USER_NOT_FOUND');
    if (target.role === 'admin') assertOtherAdmin(db, userId);
    return deleteUserRows(db, userId);
  }).immediate();
}

export async function deleteAccount(ctx: UserContext): Promise<{ deletedRows: Record<string, number> }> {
  const { db } = getRuntime();
  const result = await withCritical(async () => ({ deletedRows: deleteUserChecked(db, ctx.userId) }));
  // Fotos sind Dateien, keine Zeilen (Spec Bilder B4): nach dem Löschen der Zeilen auch die Dateien.
  await removeAccountPhotos(ctx.userId);
  return result;
}
/**
 * Eigenes Konto löschen (Spec §8.5) nur mit dem aktuellen Passwort (Security-Check TCG-5, Durchgang 2): geprüft im Abschnitt, unmittelbar vor dem Löschen, und
 * über dieselbe Drosselung wie die Anmeldung (`limitSignIn`, je Adresse und Konto bzw. Geräte-Cookie), damit das Formular kein Passwort-Orakel ohne Bremse ist.
 * Ein falsches Passwort zählt als Fehlversuch (`INVALID_PASSWORD`), das Konto bleibt.
 */
export async function deleteOwnAccountWithPassword(ctx: UserContext, source: Headers, password: string): Promise<{ deletedRows: Record<string, number> }> {
  const { auth, db } = getRuntime();
  const email = (db.$client.prepare('SELECT email FROM user WHERE id = ?').get(ctx.userId) as { email: string } | undefined)?.email;
  if (!email) throw apiError('USER_NOT_FOUND');
  const deletedRows = await limitSignIn(auth, source, email, () => withCritical(async () => {
    const context = await auth.$context;
    const account = await context.internalAdapter.findCredentialAccount(ctx.userId);
    const matches = !!account?.password && password.length <= context.password.config.maxPasswordLength
      && await context.password.verify({ hash: account.password, password });
    return matches ? deleteUserChecked(db, ctx.userId) : null;
  }), rows => rows === null);
  if (!deletedRows) throw apiError('INVALID_PASSWORD');
  // Fotos sind Dateien, keine Zeilen (Spec Bilder B4): nach dem Löschen der Zeilen auch die Dateien.
  await removeAccountPhotos(ctx.userId);
  return { deletedRows };
}
/** Konto zu einer E-Mail-Adresse für Betreiber-Befehle ohne Sitzung (Konto-Import); Rolle laut Datenbank, ohne Treffer null. */
export function accountByEmail(db: Db, email: string): { id: string; role: 'admin' | 'user' } | null {
  const row = db.$client.prepare('SELECT id, role FROM "user" WHERE lower(email) = lower(?)').get(email) as { id: string; role: string } | undefined;
  return row ? { id: row.id, role: row.role === 'admin' ? 'admin' : 'user' } : null;
}
