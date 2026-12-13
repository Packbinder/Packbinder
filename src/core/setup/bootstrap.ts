import { and, eq } from 'drizzle-orm';
import type { Config } from '../config';
import { catalogGame, catalogItem, catalogPackageState } from '../db/schema/catalog';
import type { Db } from '../db/client';
import { runInTransaction } from '../db/tx';
import type { RunResult, Scheduler } from '../jobs/scheduler';
import { bootstrapOpen, bootstrapState, catalogStepDone, clearSetupMeta, SETUP_KEYS, writeSetupMeta, type BootstrapError } from './state';

export const BOOTSTRAP_JOB = 'setup-bootstrap';
type Failure = { code: string; message: string };

/**
 * Bootstrap nach der Ersteinrichtung (Spec Preise §6, Plan T3.3): zuerst `catalog-sync` für alle eingeschalteten Spiele (Paket,
 * bei `CATALOG_UPDATE=false` nur Paket), dann `price-sync`; erst nach fachlichem Erfolg beider `done`. Der Job selbst läuft
 * nicht in der Worker-Queue, er ruft die beiden Jobs von außen nacheinander auf. Startaufgabe: Eine offene Kette (`pending`,
 * oder `running` nach Absturz oder Stopp) wird beim Start fortgesetzt; war catalog-sync schon erfolgreich, nur noch price-sync.
 */
export function registerSetupBootstrap(scheduler: Scheduler, config: Config): void {
  scheduler.register({ id: BOOTSTRAP_JOB, cron: '29 5 * * *', scope: 'instance', catchUp: false, schedule: false, atStart: bootstrapOpen,
    async run({ db, signal }) {
      const state = bootstrapState(db);
      if (state !== 'pending' && state !== 'running') return { skipped: state ?? 'none' };
      writeSetupMeta(db, SETUP_KEYS.bootstrap, 'running');
      let step: BootstrapError['step'] = 'catalog';
      try {
        if (!catalogStepDone(db)) {
          const catalog = await chained(scheduler, 'catalog-sync', config.catalogUpdate ? undefined : { packageOnly: true }, signal);
          throwFailure(catalogFailure(catalog) ?? (config.catalogUpdate ? null : catalogMissing(db, catalog)));
          writeSetupMeta(db, SETUP_KEYS.catalogAt, new Date().toISOString());
        }
        step = 'prices';
        throwFailure(pricesFailure(await chained(scheduler, 'price-sync', undefined, signal)));
        runInTransaction(db, tx => { writeSetupMeta(tx, SETUP_KEYS.bootstrap, 'done'); clearSetupMeta(tx, SETUP_KEYS.catalogAt, SETUP_KEYS.error); });
        return { done: true };
      } catch (error) {
        // Stopp oder Absturz: Die Kette bleibt `running` und wird beim nächsten Start fortgesetzt.
        if (signal.aborted) throw error;
        const code = (error as { code?: unknown }).code;
        markFailed(db, { code: typeof code === 'string' ? code : 'INTERNAL', step, at: new Date().toISOString() });
        throw error;
      }
    },
  });
}

function markFailed(db: Db, error: BootstrapError): void {
  runInTransaction(db, tx => { writeSetupMeta(tx, SETUP_KEYS.bootstrap, 'failed'); writeSetupMeta(tx, SETUP_KEYS.error, JSON.stringify(error)); });
}

/** Startet den Job; ist er schon belegt (`running`), wartet die Kette dessen Ende ab und startet ihn erneut für sich. */
async function chained(scheduler: Scheduler, jobId: string, input: unknown, signal: AbortSignal): Promise<RunResult> {
  for (;;) {
    signal.throwIfAborted();
    const run = await scheduler.runNow(jobId, input);
    if (run.status !== 'skipped') return run;
    if (run.reason === 'stopping') throw Object.assign(new Error('Stopp während der Ersteinrichtung'), { code: 'ABORTED' });
    await scheduler.wait(jobId);
  }
}
function throwFailure(failure: Failure | null): void { if (failure) throw Object.assign(new Error(failure.message), { code: failure.code }); }

/** Fachlicher Erfolg von catalog-sync: Lauf `ok` und kein Paketfehler im Ergebnis (ein fehlendes Paket ist kein Fehler). */
export function catalogFailure(run: RunResult): Failure | null {
  if (run.status === 'error') return run.error;
  if (run.status === 'skipped') return { code: 'SETUP_CATALOG_FAILED', message: `catalog-sync übersprungen: ${run.reason}` };
  const pkg = (run.result as { package?: { error?: { code?: unknown; message?: unknown } } } | undefined)?.package;
  if (pkg?.error) return { code: typeof pkg.error.code === 'string' ? pkg.error.code : 'SETUP_CATALOG_FAILED', message: String(pkg.error.message ?? 'Paketfehler') };
  return null;
}
/**
 * Reiner Paketbetrieb (`CATALOG_UPDATE=false`): Jedes eingeschaltete Spiel braucht danach einen Katalog, aus diesem Lauf, aus
 * einem früher vollständig eingelesenen Paket oder aus früheren Abgleichen. Fehlt das Paket oder enthält es das Spiel nicht,
 * scheitert der Schritt sonst still (`no-package`, `no-matching-games`); so bleibt er für „Erneut versuchen“ offen.
 */
export function catalogMissing(db: Db, run: RunResult): Failure | null {
  const loaded = new Set((run.status === 'ok' ? (run.result as { package?: { games?: unknown } } | undefined)?.package?.games : null) as string[] | null ?? []);
  const missing = db.select({ id: catalogGame.id }).from(catalogGame).where(eq(catalogGame.enabled, true)).all().map(g => g.id)
    .filter(id => !loaded.has(id)
      && !db.select().from(catalogPackageState).where(and(eq(catalogPackageState.gameId, id), eq(catalogPackageState.status, 'complete'))).get()
      && !db.select({ id: catalogItem.id }).from(catalogItem).where(eq(catalogItem.gameId, id)).limit(1).get());
  return missing.length ? { code: 'SETUP_CATALOG_MISSING', message: `Kein Katalog für ${missing.join(', ')}: Paket fehlt oder enthält das Spiel nicht` } : null;
}
/** Leerer Umfang ist vor dem ersten Besitz bei Hobby normal; die Admin-Diagnose bleibt erhalten, blockiert aber den Erststart nicht. */
export function pricesFailure(run: RunResult): Failure | null {
  if (run.status === 'error') return run.error;
  if (run.status === 'skipped') return { code: 'SETUP_PRICES_FAILED', message: `price-sync übersprungen: ${run.reason}` };
  const games = (run.result as { games?: { gameId?: string; sources?: Record<string, { status?: string; error?: string | null }> }[] } | undefined)?.games ?? [];
  const failed = games.flatMap(g => Object.entries(g.sources ?? {}).filter(([, s]) => s.status === 'error' && s.error !== 'PRICE_SCOPE_EMPTY').map(([source, s]) => `${g.gameId}/${source}: ${s.error ?? 'error'}`));
  return failed.length ? { code: 'SETUP_PRICES_FAILED', message: failed.join('; ') } : null;
}
