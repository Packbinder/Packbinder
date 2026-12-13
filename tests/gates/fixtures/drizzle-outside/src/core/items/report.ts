import type { Db } from '../../../../../../../src/core/db/client';
import * as schema from '../../../../../../../src/core/db/schema/auth';

// Fehler mit Absicht: dasselbe über einen Namensraum-Import.
export function allSessions(db: Db) {
  return db.select().from(schema.session).all();
}
