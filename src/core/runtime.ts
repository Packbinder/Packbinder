import { upgradeIdeaSeed } from './ideas/seed-upgrade';
import { registerAuthCleanup } from './auth/cleanup';
import { registerAddonJobs } from './addons/host';
import { registerPricingJobs } from './pricing/job';
import { registerMonthlyReport } from './pricing/monthly-report';
import { registerCatalogJob, requestPackageRun } from './catalog/job';
import { packageDue } from './catalog/package-import';
import { upgradeCandidateRecords } from './catalog/candidate-upgrade';
import { upgradeFieldOrigins } from './catalog/field-origin-upgrade';
import { upgradeNameSearch } from './catalog/name-search-upgrade';
import { initializeGames } from './catalog/admin';
import { createAuth, type Auth } from './auth/auth';
import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { removeOrphanUsers } from './auth/recovery';
import { ensureSetupCode, setupCodePath } from './auth/setup-code';
import { resolveAuthSecret } from './auth/secret';
import { loadConfig, type Config } from './config';
import { closeDatabase, openDatabase, type Db } from './db/client';
import { acquireInstanceLock, type InstanceLock } from './db/lock';
import { runMigrations } from './db/migrate';
import { optimizeDatabase } from './db/optimize';
import { createScheduler, type Scheduler } from './jobs/scheduler';
import { createMailer } from './mail/mail';
import { registerSetupBootstrap } from './setup/bootstrap';
import type { SendMail } from './mail/types';

export type Runtime = { config: Config; lock: InstanceLock; db: Db; auth: Auth; sendMail: SendMail | null; scheduler: Scheduler };
const runtimeKey = Symbol.for('packbinder.runtime');
const stoppingKey = Symbol.for('packbinder.runtime.stopping');
const startingKey = Symbol.for('packbinder.runtime.starting');
const processState = globalThis as typeof globalThis & {
  [runtimeKey]?: Runtime;
  [stoppingKey]?: Promise<void>;
  [startingKey]?: Promise<Runtime>;
};

/** Laufende Runtime oder `null` (Kern-Aufrufe ohne App, etwa Befehle und Tests mit eigener Datenbank). */
export function currentRuntime(): Runtime | null { return processState[runtimeKey] ?? null; }

export function getRuntime(): Runtime {
  const runtime = processState[runtimeKey];
  if (!runtime) throw new Error('Packbinder ist noch nicht gestartet');
  return runtime;
}

// opts.fetch nur für Tests (Fake-Resend); im Betrieb das globale fetch.
export async function startRuntime(env: Record<string, string | undefined>, opts: { fetch?: typeof fetch } = {}): Promise<Runtime> {
  if (processState[stoppingKey]) await processState[stoppingKey];
  if (processState[runtimeKey]) return processState[runtimeKey];
  if (processState[startingKey]) return processState[startingKey];
  const starting = (async () => {
    const config = loadConfig(env);
    const lock = await acquireInstanceLock(config.dataDir);
    let db: Db | undefined;
    let scheduler: Scheduler | undefined;
    try {
      await removeStaleUploads(config.dataDir);
      db = await openDatabase(config.dataDir);
      await runMigrations(db, { migrationsDir: config.migrationsDir });
      upgradeFieldOrigins(db);
      upgradeNameSearch(db);
      upgradeIdeaSeed(db);
      removeOrphanUsers(db);
      // Spec Erster Start §2: bei jedem Start ohne Konto erneut im Log, damit ein Neustart den Code wieder zeigt.
      const setupCode = ensureSetupCode(config, db);
      if (setupCode) console.warn(`Packbinder: Einrichtungscode für das erste Konto: ${setupCode} (auch in ${setupCodePath(config)})`);
      initializeGames(db);
      upgradeCandidateRecords(db);
      optimizeDatabase(db);
      const sendMail = createMailer(config, opts.fetch);
      const auth = createAuth({ db, config, secret: await resolveAuthSecret(config), sendMail });
      scheduler = createScheduler(db, { timezone: config.timezone });
      registerCatalogJob(scheduler, config);
      registerPricingJobs(scheduler);
      registerAuthCleanup(scheduler);
      registerMonthlyReport(scheduler, { sendMail, baseUrl: config.baseUrl, timezone: config.timezone });
      registerAddonJobs(scheduler, db);
      registerSetupBootstrap(scheduler, config);
      const runtime = { config, lock, db, auth, sendMail, scheduler };
      processState[runtimeKey] = runtime;
      await scheduler.start();
      if (!config.catalogUpdate && await packageDue(db, config)) void requestPackageRun(scheduler);
      return runtime;
    } catch (error) {
      await scheduler?.drain();
      try { if (db) await closeDatabase(db); }
      finally { await lock.release(); }
      throw error;
    }
  })();
  processState[startingKey] = starting;
  try { return await starting; }
  finally { delete processState[startingKey]; }
}

export async function stopRuntime(): Promise<void> {
  if (processState[stoppingKey]) return processState[stoppingKey];
  if (processState[startingKey]) { try { await processState[startingKey]; } catch { return; } }
  const runtime = processState[runtimeKey];
  if (!runtime) return;
  const stopping = (async () => {
    await runtime.scheduler.drain();
    delete processState[runtimeKey];
    try { await closeDatabase(runtime.db); }
    finally { await runtime.lock.release(); }
  })();
  processState[stoppingKey] = stopping;
  try { await stopping; } finally { delete processState[stoppingKey]; }
}

// Temp-Dateien von `readUploadToFile` (`DATA_DIR/tmp/upload-*.tmp`), die ein beendeter Prozess liegen ließ; nach der Sperre, also ohne
// laufenden Upload (Security-Check TCG-5). Andere Dateien im Ordner bleiben.
async function removeStaleUploads(dataDir: string): Promise<void> {
  const dir = join(dataDir, 'tmp');
  const names = await readdir(dir).catch(() => [] as string[]);
  await Promise.all(names.filter(name => /^upload-[0-9a-f]+\.tmp$/.test(name)).map(name => rm(join(dir, name), { force: true })));
}
