import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { accountByEmail } from '../auth/account';
import { loadConfig } from '../config';
import { closeDatabase, openDatabase, type Db } from '../db/client';
import { acquireInstanceLock, InstanceLockedError } from '../db/lock';
import { pendingMigrations } from '../db/migrate';
import { importValueHistory, parseValueHistoryFile, ValueHistoryFileError, type ValueHistoryFile } from './value-history-import';

// `pnpm import:value-history --to <E-Mail> --file <datei.json> [--dry-run]` (Spec Karten §3), im Image `node dist/import/value-history.mjs`.
// Nur bei gestoppter App unter der Instanzsperre; legt keine Konten an. Die Ausgabe enthält nur Status, Anzahlen und bei einer ungültigen
// Datei Code, Zeile und Feld, nie Beträge oder Tage.
export type CliResult = { code: number; output: Record<string, unknown> };
const USAGE = 'import:value-history --to <E-Mail> --file <datei.json> [--dry-run]';
/** Obergrenze der Datei vor dem Einlesen; 3.000 Tage brauchen weit weniger. */
const MAX_BYTES = 4 * 1024 * 1024;
const invalid = (error: ValueHistoryFileError): CliResult => ({ code: 1, output: { status: 'invalid-file', error: error.code, line: error.line, field: error.field } });
const errorCode = (error: unknown): string => (error as { body?: { code?: string } }).body?.code ?? (error instanceof Error ? error.name : 'ERROR');

export async function runValueHistoryImportCli(argv: string[], env: Record<string, string | undefined>): Promise<CliResult> {
  let args;
  try { args = parseArgs({ args: argv, options: { to: { type: 'string' }, file: { type: 'string' }, 'dry-run': { type: 'boolean' } }, strict: true }).values; }
  catch { args = {}; }
  if (!args.to || !args.file) return { code: 1, output: { status: 'usage', usage: USAGE } };
  if (!existsSync(args.file)) return { code: 1, output: { status: 'no-file' } };
  let file: ValueHistoryFile;
  try {
    if (statSync(args.file).size > MAX_BYTES) throw new ValueHistoryFileError('TOO_LARGE', null, null);
    let raw: unknown;
    try { raw = JSON.parse(readFileSync(args.file, 'utf8')); } catch { throw new ValueHistoryFileError('INVALID_JSON', null, null); }
    file = parseValueHistoryFile(raw);
  } catch (error) {
    if (error instanceof ValueHistoryFileError) return invalid(error);
    throw error;
  }
  const config = loadConfig(env);
  if (!existsSync(join(config.dataDir, 'packbinder.sqlite'))) return { code: 1, output: { status: 'no-database' } };
  let lock;
  try { lock = await acquireInstanceLock(config.dataDir); }
  catch (error) { if (error instanceof InstanceLockedError) return { code: 2, output: { status: 'app-running' } }; throw error; }
  let db: Db | undefined;
  try {
    db = await openDatabase(config.dataDir);
    const pending = pendingMigrations(db, { migrationsDir: config.migrationsDir });
    if (pending.length) return { code: 1, output: { status: 'schema-outdated', pending } };
    const account = accountByEmail(db, args.to);
    if (!account) return { code: 1, output: { status: 'unknown-account' } };
    return { code: 0, output: await importValueHistory({ userId: account.id, role: account.role, db }, file, { dryRun: !!args['dry-run'], timezone: config.timezone }) };
  } catch (error) {
    if (error instanceof ValueHistoryFileError) return invalid(error);
    return { code: 1, output: { status: 'error', error: errorCode(error) } };
  } finally {
    try { if (db) await closeDatabase(db); }
    finally { await lock.release(); }
  }
}
