import type { Db } from './client';
// SQLite transactions must finish synchronously; asynchronous work belongs outside.
export function runInTransaction<T>(db: Db, fn: (tx: Db) => T extends PromiseLike<unknown> ? never : T): T {
  return db.$client.transaction(() => fn(db)).immediate();
}
/**
 * Reine Lesewege (#102): eine Lesetransaktion (`BEGIN DEFERRED`) mit festem Stand, ohne Schreibsperre. Im WAL-Modus wartet sie nie auf einen
 * Schreiber und hält keinen auf. Wer darin schreibt, bräuchte die Sperre doch; die Wege hier lesen nur (Test mit `query_only`).
 */
export function runInReadTransaction<T>(db: Db, fn: (tx: Db) => T extends PromiseLike<unknown> ? never : T): T {
  return db.$client.transaction(() => fn(db)).deferred();
}
