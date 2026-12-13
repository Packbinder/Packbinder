import type { Db } from '../db/client';

// Ein Konto ohne Zeile in account ist eine halbe Anlage (es gibt nur E-Mail + Passwort): beim Start löschen.
export function removeOrphanUsers(db: Db): { removed: number } {
  const removeOrphans = db.$client.transaction(() => {
    const orphan = "SELECT id FROM user WHERE NOT EXISTS (SELECT 1 FROM account WHERE account.user_id = user.id)";
    db.$client.prepare(`DELETE FROM session WHERE user_id IN (${orphan})`).run();
    db.$client.prepare(`DELETE FROM verification WHERE value IN (${orphan})`).run();
    return db.$client.prepare(`DELETE FROM user WHERE id IN (${orphan})`).run().changes;
  });
  const removed = removeOrphans.immediate();
  if (removed > 0) console.warn(`Packbinder: ${removed} halb angelegte Konten entfernt`);
  return { removed };
}
