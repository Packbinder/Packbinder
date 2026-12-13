import { setTimeout as sleep } from 'node:timers/promises';
import type { SourceKey } from './records';

export class CatalogBudgetExceeded extends Error {
  constructor() { super('abgebrochen wegen Budget'); }
}
type BudgetStop = { kind: 'source'; source: string; reason: string } | { kind: 'deadline'; reason: string };
export type SetBudget = {
  plan(keys: SourceKey[]): void;
  start(key: SourceKey): boolean;
  finish(key: SourceKey): void;
};
export function createCatalogBudget(opts: {
  deadlineMs?: number; now?: () => number;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
} = {}) {
  const now = opts.now ?? Date.now; const controller = new AbortController();
  const pending = new Map<string, SourceKey & { game: string }>(); const failed = new Set<string>();
  const unavailable = new Map<string, number>(); const stopped = new Set<string>();
  const token = (game: string, key: SourceKey) => JSON.stringify([game, key.source, key.externalId]);
  const expire = () => controller.abort(new CatalogBudgetExceeded());
  // Real requests and waits must also stop while no loader checkpoint is executing.
  let timer: ReturnType<typeof setTimeout> | undefined;
  function schedule() {
    if (opts.deadlineMs === undefined) return;
    const remaining = opts.deadlineMs - now();
    if (remaining <= 0) { expire(); return; }
    timer = setTimeout(schedule, Math.min(2_147_483_647, remaining)); timer.unref();
  }
  schedule();
  function check() {
    if (opts.deadlineMs !== undefined && now() >= opts.deadlineMs) expire();
    controller.signal.throwIfAborted();
  }
  return {
    signal: controller.signal, now, check,
    dispose() { clearTimeout(timer); },
    async wait(ms: number, signal: AbortSignal) {
      check();
      const remaining = opts.deadlineMs === undefined ? ms : Math.max(0, opts.deadlineMs - now());
      await (opts.sleep ?? (async (delay, abort) => { await sleep(delay, undefined, { signal: abort }); }))(Math.min(ms, remaining), signal);
      check();
    },
    forGame(game: string): SetBudget {
      return {
        plan(keys) { for (const key of keys) pending.set(token(game, key), { game, ...key }); },
        start(key) { check(); return !stopped.has(key.source); },
        finish(key) { const id = token(game, key); if (!failed.has(id)) pending.delete(id); },
      };
    },
    sourceStopped(source: string) { check(); return stopped.has(source); },
    recordUnavailable(game: string, key: SourceKey, setKey: SourceKey) {
      const id = token(game, setKey); failed.add(id); pending.set(id, { game, ...setKey });
      const count = (unavailable.get(key.source) ?? 0) + 1; unavailable.set(key.source, count);
      if (count >= 50) stopped.add(key.source);
    },
    report(game?: string) {
      const stops: BudgetStop[] = [...stopped].map(source => ({ kind: 'source', source, reason: 'abgebrochen wegen Budget' }));
      if (controller.signal.aborted) stops.push({ kind: 'deadline', reason: 'abgebrochen wegen Budget' });
      const openSets = [...pending.values()].filter(key => (!game || key.game === game) && (controller.signal.aborted || stopped.has(key.source)));
      return { stops, openSets };
    },
  };
}
export type CatalogBudget = ReturnType<typeof createCatalogBudget>;
