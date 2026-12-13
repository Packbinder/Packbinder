import { jobAccounts } from '../userdata/instance/accounts';
import type { UserContext } from '../auth/types';
import { Cron } from 'croner';
import { and, desc, eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import { jobRun } from '../db/schema/jobs';

export type JobDefinition = {
  id: string; cron: string; scope: 'instance' | 'user'; catchUp: boolean; schedule?: boolean;
  isDue?: (db: Db, slot: Date) => Promise<boolean>;
  /** Startaufgabe: einmal bei `start()`, unabhängig von Zeitplan und Nachholen, wenn `atStart` wahr ist. */
  atStart?: (db: Db) => boolean;
  run: (ctx: { db: Db; now: Date; input?: unknown; signal: AbortSignal; user?: UserContext }) => Promise<unknown>;
};
export type RunResult = { status: 'ok'; result?: unknown } | { status: 'skipped'; reason: 'running' | 'stopping' } | { status: 'error'; error: { code: string; message: string } };
export interface Scheduler {
  register(job: JobDefinition): void; start(): Promise<void>; stop(): void;
  runNow(jobId: string, input?: unknown): Promise<RunResult>; idle(): Promise<void>; drain(): Promise<void>;
  /** Wartet, bis ein gerade laufender Lauf dieses Jobs endet (sofort, wenn keiner läuft). */
  wait(jobId: string): Promise<void>;
}

export async function lastSuccessfulRun(db: Db, jobId: string): Promise<Date | null> {
  const row = db.select({ startedAt: jobRun.startedAt }).from(jobRun)
    .where(and(eq(jobRun.jobId, jobId), eq(jobRun.status, 'ok')))
    .orderBy(desc(jobRun.startedAt), desc(jobRun.id)).get();
  return row ? new Date(row.startedAt) : null;
}
export async function lastRun(db: Db, jobId: string): Promise<{ status: string; message: string | null } | null> {
  return db.select({ status: jobRun.status, message: jobRun.message }).from(jobRun)
    .where(eq(jobRun.jobId, jobId)).orderBy(desc(jobRun.id)).get() ?? null;
}

export function createScheduler(db: Db, opts: { timezone: string; now?: () => Date }): Scheduler {
  const now = opts.now ?? (() => new Date());
  const jobs = new Map<string, { definition: JobDefinition; timer: Cron }>();
  const running = new Map<string, { controller: AbortController; done: Promise<RunResult>; rowId?: number }>();
  const pending = new Set<Promise<unknown>>();
  let started = false; let stopping = false;
  function errorInfo(error: unknown) {
    const raw = error as { code?: unknown; message?: unknown } | null;
    const code = typeof raw?.code === 'string' ? raw.code.startsWith('SQLITE_BUSY') ? 'DB_BUSY' : raw.code : 'INTERNAL';
    return { code, message: error instanceof Error ? error.message : String(raw?.message ?? error) };
  }
  function runNow(jobId: string, input?: unknown): Promise<RunResult> {
    if (stopping) return Promise.resolve({ status: 'skipped', reason: 'stopping' });
    const job = jobs.get(jobId)?.definition;
    if (!job) return Promise.reject(new Error(`Unbekannter Job: ${jobId}`));
    if (running.has(jobId)) return Promise.resolve({ status: 'skipped', reason: 'running' });
    const controller = new AbortController(); const at = now();
    const entry: { controller: AbortController; done: Promise<RunResult>; rowId?: number } = { controller, done: undefined! };
    const done = Promise.resolve().then(async (): Promise<RunResult> => {
      try {
        entry.rowId = db.insert(jobRun).values({ jobId, startedAt: at.toISOString(), status: 'running' }).returning({ id: jobRun.id }).get().id;
        controller.signal.throwIfAborted();
        const base = { db, now: at, input, signal: controller.signal };
        let result: unknown;
        if (job.scope === 'user') {
          const results: unknown[] = [];
          for (const user of jobAccounts(db)) { controller.signal.throwIfAborted(); results.push(await job.run({ ...base, user })); }
          result = results;
        } else result = await job.run(base);
        controller.signal.throwIfAborted();
        db.update(jobRun).set({ status: 'ok', finishedAt: now().toISOString(), message: JSON.stringify({ result }) }).where(eq(jobRun.id, entry.rowId)).run();
        return result === undefined ? { status: 'ok' } : { status: 'ok', result };
      } catch (cause) {
        const error = controller.signal.aborted ? { code: 'ABORTED', message: 'abgebrochen beim Stopp' } : errorInfo(cause);
        if (entry.rowId !== undefined) {
          try { db.update(jobRun).set({ status: 'error', finishedAt: now().toISOString(), message: JSON.stringify({ ...error, gameId: (input as { gameId?: unknown } | undefined)?.gameId }) }).where(eq(jobRun.id, entry.rowId)).run(); }
          catch { /* A held SQLite writer can also prevent error logging; keep the original code. */ }
        }
        return { status: 'error', error };
      } finally { running.delete(jobId); }
    });
    entry.done = done; running.set(jobId, entry); return done;
  }
  function stop() { for (const { timer } of jobs.values()) timer.stop(); }
  async function idle() {
    while (running.size || pending.size) await Promise.allSettled([...running.values()].map(e => e.done).concat([...pending] as Promise<RunResult>[]));
  }
  return {
    register(definition) {
      if (started || stopping) throw new Error('Jobs vor dem Start registrieren');
      if (jobs.has(definition.id)) throw new Error(`Job bereits registriert: ${definition.id}`);
      const timer = new Cron(definition.cron, { timezone: opts.timezone, paused: true }, async () => { await runNow(definition.id); });
      jobs.set(definition.id, { definition, timer });
    },
    runNow, idle, stop,
    async wait(jobId) { await running.get(jobId)?.done; },
    async start() {
      if (started || stopping) return; started = true;
      const activeIds = new Set([...running.values()].map(e => e.rowId));
      for (const row of db.select({ id: jobRun.id }).from(jobRun).where(eq(jobRun.status, 'running')).all()) {
        if (!activeIds.has(row.id)) db.update(jobRun).set({ status: 'error', message: JSON.stringify({ code: 'ABORTED', message: 'abgebrochen' }), finishedAt: now().toISOString() }).where(eq(jobRun.id, row.id)).run();
      }
      for (const { definition, timer } of jobs.values()) {
        if (definition.atStart?.(db)) { const atStart = runNow(definition.id); pending.add(atStart); void atStart.finally(() => pending.delete(atStart)); }
        if (definition.schedule === false) continue;
        if (definition.catchUp) {
          const catchUp = (async () => {
            const slot = timer.previousRuns(1, now())[0];
            if (!slot) return;
            const due = definition.isDue ? await definition.isDue(db, slot) : await lastSuccessfulRun(db, definition.id).then(last => !last || last < slot);
            if (due) await runNow(definition.id);
          })();
          pending.add(catchUp); void catchUp.catch(() => {}).finally(() => pending.delete(catchUp));
        }
        timer.resume();
      }
    },
    async drain() {
      stopping = true; stop();
      for (const { controller } of running.values()) controller.abort();
      await idle();
    },
  };
}
