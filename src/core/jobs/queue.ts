import type { Scheduler } from './scheduler';

/** Reiht eine Worker-Arbeit hinter alle vorigen derselben Queue; abgebrochen wird vor dem Start, laufende Arbeit endet selbst. */
export type WorkerQueue = <T>(signal: AbortSignal, run: () => Promise<T>) => Promise<T>;
const queues = new WeakMap<Scheduler, WorkerQueue>();

/**
 * Eine Worker-Queue je Scheduler (Spec Preise §6, Plan T3.1): `catalog-sync`, `price-sync`, `collection-snapshot`,
 * `price-delete` und `price-prune` laufen nacheinander, nie gleichzeitig. Wer in der Queue läuft, darf nie selbst auf einen
 * anderen Job dieser Queue warten (Deadlock); die Bootstrap-Kette ruft die Jobs deshalb von außen nacheinander auf.
 */
export function workerQueue(scheduler: Scheduler): WorkerQueue {
  let queue = queues.get(scheduler);
  if (!queue) {
    let tail: Promise<unknown> = Promise.resolve();
    queue = <T>(signal: AbortSignal, run: () => Promise<T>): Promise<T> => {
      const result = tail.catch(() => {}).then(() => { signal.throwIfAborted(); return run(); });
      tail = result; return result;
    };
    queues.set(scheduler, queue);
  }
  return queue;
}
