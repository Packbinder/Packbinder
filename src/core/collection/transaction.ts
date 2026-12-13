import type { UserContext } from '../auth/types';
import { isDatabaseBusy } from '../db/errors';
import { runInReadTransaction, runInTransaction } from '../db/tx';
import { getRuntime } from '../runtime';
import { fail } from './rules';

/** Eine synchrone `BEGIN IMMEDIATE`-Transaktion für Bestandsarbeit; ausgeschöpftes SQLite-Timeout wird `DB_BUSY`. */
export function collectionTransaction<T>(ctx: UserContext, fn: (ctx: UserContext) => T extends PromiseLike<unknown> ? never : T): T {
  const db = ctx.db ?? getRuntime().db;
  try { return runInTransaction(db, tx => fn({ ...ctx, db: tx })); }
  catch (error) { if (isDatabaseBusy(error)) fail('DB_BUSY'); throw error; }
}

/** Dasselbe für reine Lesewege (Bestand, Übersicht; #102): Lesetransaktion ohne Schreibsperre, `fn` schreibt nichts. */
export function collectionRead<T>(ctx: UserContext, fn: (ctx: UserContext) => T extends PromiseLike<unknown> ? never : T): T {
  const db = ctx.db ?? getRuntime().db;
  try { return runInReadTransaction(db, tx => fn({ ...ctx, db: tx })); }
  catch (error) { if (isDatabaseBusy(error)) fail('DB_BUSY'); throw error; }
}
