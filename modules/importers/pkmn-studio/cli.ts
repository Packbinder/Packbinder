import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { registerAddonTables } from '../../../src/core/addons/registry';
import { accountByEmail } from '../../../src/core/auth/account';
import { loadConfig } from '../../../src/core/config';
import { closeDatabase, openDatabase, type Db } from '../../../src/core/db/client';
import { acquireInstanceLock, InstanceLockedError } from '../../../src/core/db/lock';
import { pendingMigrations } from '../../../src/core/db/migrate';
import { catalogCardsInSet, catalogItemsByKey, importPlan } from '../../../src/core/exchange/import';
import { readPkmnExport } from './export';
import { loadIdMap, type IdMap } from './id-map';
import { planPkmnImport } from './plan';

// `pnpm import:pkmn-studio --from <daten.json|zip> --to <E-Mail> [--dry-run]` (Spec Umzug §2.1, Plan U3), dazu
// `--replace-import [--legacy-unchanged --expect <Posten>/<Ordner>/<eigene Produkte>]` (Plan Öffnen B2).
// Nur bei gestoppter App unter der Instanzsperre; legt keine Konten an, verschickt keine Mails. Die Ausgabe enthält nur Anzahlen,
// Tabellennamen und Status. Was nicht übernommen wird, steht mit Namen nur in der Liste „Zu klären“ im Konto (Nachtrag Abgleich §2);
// eine Verlustdatei auf dem Server gibt es nicht mehr.
export type CliResult = { code: number; output: Record<string, unknown> };
const errorCode = (error: unknown): string => {
  const body = (error as { body?: { code?: string } }).body;
  if (body?.code) return body.code;
  if ((error as { name?: string }).name === 'ZodError') return 'INVALID_EXPORT';
  return error instanceof Error ? error.message : 'ERROR';
};

export async function runImportCli(argv: string[], env: Record<string, string | undefined>, opts: { idMap?: IdMap } = {}): Promise<CliResult> {
  let args;
  try {
    args = parseArgs({ args: argv, options: { from: { type: 'string' }, to: { type: 'string' }, 'dry-run': { type: 'boolean' },
      'replace-import': { type: 'boolean' }, 'legacy-unchanged': { type: 'boolean' }, expect: { type: 'string' } }, strict: true }).values;
  } catch { args = {}; }
  const expected = /^(\d+)\/(\d+)\/(\d+)$/.exec(args.expect ?? '');
  const legacy = args['legacy-unchanged'];
  // Der einmalige Weg nur zusammen mit Ersetzen und den Zahlen des damaligen Imports; `--expect` allein hat keine Bedeutung.
  if (!args.from || !args.to || (legacy || args.expect !== undefined) && (!args['replace-import'] || !legacy || !expected))
    return { code: 1, output: { status: 'usage', usage: 'import:pkmn-studio --from <daten.json|zip> --to <E-Mail> [--dry-run] [--replace-import [--legacy-unchanged --expect <Posten>/<Ordner>/<eigene Produkte>]]' } };
  const replace = args['replace-import'] ? { legacy: expected ? { entries: Number(expected[1]), folders: Number(expected[2]), ownProducts: Number(expected[3]) } : undefined } : undefined;
  const config = loadConfig(env);
  let bytes: Buffer; let plan;
  try {
    bytes = readFileSync(args.from);
    plan = { doc: readPkmnExport(bytes) };
  } catch (error) { return { code: 1, output: { status: 'invalid-export', error: errorCode(error) } }; }
  const marker = `pkmn-studio:${createHash('sha256').update(bytes).digest('hex')}`;
  if (!existsSync(join(config.dataDir, 'packbinder.sqlite'))) return { code: 1, output: { status: 'no-database' } };
  let lock;
  try { lock = await acquireInstanceLock(config.dataDir); }
  catch (error) { if (error instanceof InstanceLockedError) return { code: 2, output: { status: 'app-running' } }; throw error; }
  let db: Db | undefined;
  try {
    db = await openDatabase(config.dataDir);
    const pending = pendingMigrations(db, { migrationsDir: config.migrationsDir });
    if (pending.length) return { code: 1, output: { status: 'schema-outdated', pending } };
    // Ohne laufende App registriert niemand die Addon-Tabellen; ohne sie sähen Leerprüfung und Ersetzen keine Addon-Zeilen
    // (Gegenlesen #60). Nur registrieren, nicht migrieren: Das hat die App beim letzten Start getan.
    registerAddonTables();
    const account = accountByEmail(db, args.to);
    if (!account) return { code: 1, output: { status: 'unknown-account' } };
    const tx = db;
    const result = planPkmnImport(plan.doc, opts.idMap ?? loadIdMap(), query => catalogItemsByKey(tx, query), { cardsInSet: query => catalogCardsInSet(tx, query) });
    const outcome = await importPlan({ userId: account.id, role: account.role, db }, result.plan, { marker, dryRun: !!args['dry-run'], replace });
    return { code: ['not-empty', 'changed', 'not-replaceable'].includes(outcome.status) ? 1 : 0, output: { ...outcome, summary: result.summary } };
  } catch (error) {
    return { code: 1, output: { status: 'error', error: errorCode(error) } };
  } finally {
    try { if (db) await closeDatabase(db); }
    finally { await lock.release(); }
  }
}
