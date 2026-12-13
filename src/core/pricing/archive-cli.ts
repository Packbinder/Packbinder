import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { loadConfig } from '../config';
import { closeDatabase, openDatabase, type Db } from '../db/client';
import { acquireInstanceLock, InstanceLockedError } from '../db/lock';
import { pendingMigrations } from '../db/migrate';
import { pricesDirFor } from '../db/prices/file';
import { priceArchiveMappings } from '../modules/price-archives';
import { importPriceArchiveGap, importPriceArchive, type PriceArchiveMapping } from './archive';
import { archiveCardNumbers, archivePriceKeyLookup } from '../userdata/instance/pricing';
import { pricesMigrated } from './store/markers';

// `pnpm import:price-archive --game <spiel> --source <quelle> --file <csv.gz> [--gap] [--dry-run]` (Spec Umzug §3, Plan A1). Nur bei
// gestoppter App unter der Instanzsperre und nur für ein Spiel, dessen Preise schon in der Preisdatei liegen (sonst überschriebe der
// spätere Umzug aus `price_point` das Archiv). Die Ausgabe enthält nur Anzahlen, Tage und Codes, nie IDs oder Preise des Archivs.
export type CliResult = { code: number; output: Record<string, unknown> };
const USAGE = 'import:price-archive --game <spiel> --source <quelle> --file <csv.gz> [--gap] [--dry-run]';
const errorCode = (error: unknown): string => {
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : error instanceof Error ? error.name : 'ERROR';
};

export async function runPriceArchiveCli(argv: string[], env: Record<string, string | undefined>, opts: { mappings?: readonly PriceArchiveMapping[]; now?: Date } = {}): Promise<CliResult> {
  let args;
  try { args = parseArgs({ args: argv, options: { game: { type: 'string' }, source: { type: 'string' }, file: { type: 'string' }, gap: { type: 'boolean' }, 'dry-run': { type: 'boolean' } }, strict: true }).values; }
  catch { args = {}; }
  if (!args.game || !args.source || !args.file) return { code: 1, output: { status: 'usage', usage: USAGE } };
  const mapping = (opts.mappings ?? priceArchiveMappings()).find(m => m.gameId === args.game && m.source === args.source);
  if (!mapping) return { code: 1, output: { status: 'no-mapping' } };
  if (!existsSync(args.file)) return { code: 1, output: { status: 'no-file' } };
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
    if (!pricesMigrated(db, mapping.gameId)) return { code: 1, output: { status: 'prices-not-migrated' } };
    const result = await (args.gap ? importPriceArchiveGap : importPriceArchive)(pricesDirFor(db), { mapping, lookup: archivePriceKeyLookup(db, mapping.gameId, mapping.source), cardNumbers: archiveCardNumbers(db, mapping.gameId), file: args.file, timezone: config.timezone, dryRun: !!args['dry-run'], ...(opts.now && { now: opts.now }) });
    return { code: result.status === 'empty' ? 1 : 0, output: result };
  } catch (error) {
    return { code: 1, output: { status: 'error', error: errorCode(error) } };
  } finally {
    try { if (db) await closeDatabase(db); }
    finally { await lock.release(); }
  }
}
