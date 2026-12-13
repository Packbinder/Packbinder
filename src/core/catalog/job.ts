import { and, eq, lt, isNull, or } from 'drizzle-orm';
import type { Config } from '../config';
import { optimizeDatabase } from '../db/optimize';
import { workerQueue } from '../jobs/queue';
import type { Scheduler } from '../jobs/scheduler';
import { catalogGame, catalogPackageState } from '../db/schema/catalog';
import { saveDownload } from './download-state';
import { packageDue, packageFloor } from './package-import';
import { runDownloadInWorker, runSyncInWorker, runPackageInWorker } from './worker-client';
/** Gesamtfrist eines Instanz-Laufs des Katalogs (#94): Danach beendet das Budget den Quellen-Abgleich jedes Spiels geordnet (Sets bleiben `partial`). */
export const CATALOG_SYNC_DEADLINE_MS = 6 * 3_600_000;
const requests = new WeakMap<Scheduler, () => Promise<unknown>>();
export function requestPackageRun(scheduler: Scheduler): Promise<unknown> { return requests.get(scheduler)?.() ?? Promise.resolve(); }
export function registerCatalogJob(scheduler: Scheduler, config: Config): void {
  let packagePending = false; const serial = workerQueue(scheduler);
  requests.set(scheduler, async () => {
    if (!config.catalogPackage) return;
    packagePending = true;
    return scheduler.runNow('catalog-sync', { packageOnly: true });
  });
  scheduler.register({ id: 'catalog-sync', cron: '23 4 * * *', scope: 'instance', schedule: config.catalogUpdate, catchUp: true,
    async isDue(db, slot) { return await packageDue(db, config) || Boolean(db.select().from(catalogGame).where(and(eq(catalogGame.enabled, true), or(isNull(catalogGame.lastSyncAt), lt(catalogGame.lastSyncAt, slot.toISOString())))).limit(1).get()); },
    // In der gemeinsamen Worker-Queue mit den Preis-Jobs (Plan T3.1): Paket und Quellen nie parallel zu Preisabruf oder Tagesstand.
    run: ({ db, input, signal }) => serial(signal, async () => {
      const { gameId, packageOnly } = (input as { gameId?: string; packageOnly?: boolean } | undefined) ?? {};
      const games = db.select().from(catalogGame).where(and(eq(catalogGame.enabled, true), gameId ? eq(catalogGame.id, gameId) : undefined)).all();
      if (gameId && !games.length) throw Object.assign(new Error('Spiel nicht eingeschaltet oder unbekannt'), { code: 'NOT_FOUND' });
      const results: Record<string, unknown> = {}; const deadlineMs = Date.now() + CATALOG_SYNC_DEADLINE_MS;
      // Paket-Download nur in vollen Läufen (Timer, Nachholen, Admin), nie in reinen Paketläufen (Start, Einschalten; Fall 16).
      // Ein Download-Fehler steht im Ergebnis und lässt das vorhandene Paket gelten; der Job bleibt grün (Plan M6 R1.4).
      async function packages(download: boolean) {
        packagePending = false;
        const enabled = db.select().from(catalogGame).where(eq(catalogGame.enabled, true)).all().map(g => g.id);
        if (!config.catalogPackage || !enabled.length) return;
        if (download && config.catalogUrl) {
          const keep = [...new Set(db.select({ version: catalogPackageState.version }).from(catalogPackageState).all().map(r => r.version))];
          try { results.download = await runDownloadInWorker(keep, packageFloor(db), signal); }
          catch (error) { signal.throwIfAborted(); results.download = { error: { code: (error as { code?: string }).code ?? 'DOWNLOAD_ERROR', message: (error as Error).message } }; }
          saveDownload(db, results.download as Parameters<typeof saveDownload>[1]);
        }
        try { results.package = await runPackageInWorker(enabled, signal); }
        catch (error) { signal.throwIfAborted(); results.package = { error: { code: (error as { code?: string }).code ?? 'PACKAGE_ERROR', message: (error as Error).message } }; }
      }
      try {
        await packages(!packageOnly);
        if (!packageOnly) for (const game of games) { signal.throwIfAborted(); results[game.id] = await runSyncInWorker(game.id, signal, deadlineMs); }
      } finally { while (packagePending && !signal.aborted) await packages(false); }
      // Statistik für die neuen Zeilen (Paket und Quellen), noch in der Queue; ein Fehler steht nur im Log.
      optimizeDatabase(db);
      return gameId ? { ...(results[gameId] as object), package: results.package, download: results.download } : results;
    }),
  });
}
