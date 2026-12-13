import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { getRuntime } from '../runtime';
import type { ApplyResult } from './apply';
import type { importPackage } from './package-import';
import type { DownloadResult } from './package-download';
import { pricesDir } from '../db/prices/file';
import { answerFileRequest, fileRequestOf } from '../pricing/store/files';
import type { PriceProfile } from '../pricing/visibility';
/** `deadlineMs`: Gesamtfrist des Instanz-Laufs (Zeitpunkt, #94); das Budget von `syncGame` beendet den Abgleich danach geordnet. */
export function runSyncInWorker(gameId: string, signal: AbortSignal, deadlineMs?: number): Promise<ApplyResult> { return runWorker({ task: 'sync', gameId, deadlineMs }, signal); }
export function runPackageInWorker(games: string[], signal: AbortSignal): Promise<Awaited<ReturnType<typeof importPackage>>> { return runWorker({ task: 'package', games }, signal); }
/** Paket-Download (Plan M6 R1.2); `keep` sind die zuletzt importierten Versionen, `floor` die höchste davon (`packageFloor`). */
export function runDownloadInWorker(keep: string[], floor: string | null, signal: AbortSignal): Promise<DownloadResult> { return runWorker({ task: 'download', keep, floor }, signal); }
/** `deadlineMs`: Gesamtfrist des Preis-Laufs (Zeitpunkt, #94); danach bricht der Worker am nächsten Prüfpunkt mit `DEADLINE` ab. */
export function runPricesInWorker(gameId: string | undefined, signal: AbortSignal, deadlineMs?: number): Promise<unknown> { return runWorker({ task: 'prices', gameId, deadlineMs }, signal); }
export function runSnapshotInWorker(signal: AbortSignal): Promise<unknown> { return runWorker({ task: 'snapshot' }, signal); }
/** Preisdaten eines Spiels löschen; der Worker bittet die App vorher, ihre Verbindungen zu schließen. */
export function runPriceDeleteInWorker(gameId: string, signal: AbortSignal): Promise<{ gameId: string; bytes: number }> { return runWorker({ task: 'prices-delete', gameId }, signal); }
/** Preisdaten außerhalb des Umfangs eines Profils löschen (Profilwechsel abwärts mit Bestätigung). */
export function runPricePruneInWorker(profile: PriceProfile, signal: AbortSignal): Promise<{ profile: PriceProfile; games: { gameId: string; bytes: number }[] }> { return runWorker({ task: 'prices-prune', profile }, signal); }
/** Nur E2E (E2E_SEED=1): synthetische Preise über den Import-Weg der Preisdatei, geschrieben vom Worker. */
export function runE2EPricesInWorker(games: string[], today: string, signal: AbortSignal): Promise<{ pricePoints: number; gapDays: number; offDays: number }> { return runWorker({ task: 'e2e-prices', games, today }, signal); }
function runWorker<T>(task: { task: 'sync'; gameId: string; deadlineMs?: number } | { task: 'package'; games: string[] } | { task: 'download'; keep: string[]; floor: string | null } | { task: 'prices'; gameId?: string; deadlineMs?: number } | { task: 'snapshot' } | { task: 'prices-delete'; gameId: string } | { task: 'prices-prune'; profile: PriceProfile } | { task: 'e2e-prices'; games: string[]; today: string }, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted(); const { config } = getRuntime();
  return new Promise((resolve, reject) => {
    // This is a separately built Node artifact, not a Turbopack worker entry.
    const worker = Reflect.construct(Worker, [join(config.workerDir, 'catalog-worker.mjs'), { resourceLimits: { maxOldGenerationSizeMb: 384 }, workerData: { ...task, dataDir: config.dataDir, version: config.version, timezone: config.timezone, priceMaxAgeDays: config.priceMaxAgeDays, dir: config.catalogPackageDir, keysDir: config.catalogPublicKeys, catalogUrl: config.catalogUrl } }]) as Worker;
    let result: T | undefined; let failure: Error | undefined;
    const abort = () => { void worker.terminate(); };
    signal.addEventListener('abort', abort, { once: true }); if (signal.aborted) abort();
    worker.on('message', (message: { result?: T; error?: { code: string; message: string } }) => {
      // Der Preis-Worker bittet die App, ihre Verbindungen zu einer Preisdatei zu schließen bzw. wieder zu öffnen.
      const request = fileRequestOf(message);
      if (request) { answerFileRequest(pricesDir(config.dataDir), request); worker.postMessage({ filesAck: request.id }); return; }
      if (message.error) failure = Object.assign(new Error(message.error.message), { code: message.error.code }); else result = message.result;
    });
    worker.on('error', error => { failure = error; });
    // A message alone does not prove that the worker has stopped touching SQLite.
    worker.on('exit', code => {
      signal.removeEventListener('abort', abort);
      if (signal.aborted) reject(Object.assign(new Error('abgebrochen beim Stopp'), { code: 'ABORTED' }));
      else if (failure) reject(failure);
      else if (code !== 0 || !result) reject(Object.assign(new Error(`Worker ohne Ergebnis beendet (${code})`), { code: 'INTERNAL' }));
      else resolve(result);
    });
  });
}
