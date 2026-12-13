import type { Db } from '../../../../../../../src/core/db/client';
import { user } from '../../../../../../../src/core/db/schema/auth';

// Fehler mit Absicht: Drizzle-Zugriff auf eine Nutzertabelle außerhalb von repo/, ohne Nutzerkontext.
export function allUsers(db: Db) {
  return db.select().from(user).all();
}
