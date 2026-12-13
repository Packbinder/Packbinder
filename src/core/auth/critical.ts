import { AsyncLocalStorage } from 'node:async_hooks';

// Prozessweiter Abschnitt für Regeln, die zählen (erstes Konto, letzter Admin, Stundengrenze).
// Ein Prozess reicht: die Instanzsperre aus M1 verhindert einen zweiten.
// `public` und `setupCode` je Registrierungsversuch (Spec Erster Start §2): öffentliche Wege brauchen auf leerer Instanz den Einrichtungscode.
export type CriticalStore = { token: symbol; createdUserId: string | null; public: boolean; setupCode: string | null };

type State = { tail: Promise<unknown>; owner: symbol | null; storage: AsyncLocalStorage<CriticalStore> };
const stateKey = Symbol.for('packbinder.auth.critical');
const processState = globalThis as typeof globalThis & { [stateKey]?: State };

function state(): State {
  return processState[stateKey] ??= { tail: Promise.resolve(), owner: null, storage: new AsyncLocalStorage() };
}

// Nur der aktive Besitzer zählt: ein wartender, fremder oder nachlaufender Kontext liefert null.
export function currentStore(): CriticalStore | null {
  const { storage, owner } = state();
  const store = storage.getStore();
  return store && owner !== null && store.token === owner ? store : null;
}

export function inCritical(): boolean {
  return currentStore() !== null;
}

export function withCritical<T>(fn: (store: CriticalStore) => Promise<T>): Promise<T> {
  const current = currentStore();
  // Verschachtelt im eigenen Abschnitt: direkt weiterlaufen, sonst wartete der Abschnitt auf sich selbst.
  if (current) return fn(current);
  const s = state();
  const run = s.tail.then(async () => {
    const store: CriticalStore = { token: Symbol('critical'), createdUserId: null, public: false, setupCode: null };
    s.owner = store.token;
    try {
      return await s.storage.run(store, () => fn(store));
    } finally {
      s.owner = null;
    }
  });
  s.tail = run.catch(() => undefined);
  return run;
}
