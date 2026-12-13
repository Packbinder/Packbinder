'use client';
import { useMemo } from 'react';
import type { ScopedAction } from '@/app/_lib/action';
import type { ActionResult } from '@/app/_lib/errors';
import { useFormScope } from './form-scope';
import { discardBrowserDrafts } from './form-state';

export type { ScopedAction };
export const ACCOUNT_CHANGED_PARAM = 'accountChanged';
type Unscoped<F> = F extends ScopedAction<infer A, infer T> ? (...args: A) => Promise<ActionResult<T>> : never;

/**
 * Nach `ACCOUNT_CHANGED` (Nachbesserung PR #38): Entwürfe und letzte Werte verwerfen und die Seite vollständig neu laden, damit
 * kein Formular des alten Kontos stehen bleibt; der Hinweis erscheint über den Abfrage-Parameter.
 */
export function reloadAfterAccountChange(): void {
  discardBrowserDrafts();
  const url = new URL(window.location.href);
  url.searchParams.set(ACCOUNT_CHANGED_PARAM, '1');
  window.location.replace(url);
}

function bind<A extends unknown[], T>(action: ScopedAction<A, T>, scope: string) {
  return async (...args: A): Promise<ActionResult<T>> => {
    const result = await action(scope, ...args);
    if (!result.ok && result.code === 'ACCOUNT_CHANGED') reloadAfterAccountChange();
    return result;
  };
}

/** Bindet Server Actions mit Nutzerkontext an die Kontokennung, mit der diese Seite gerendert wurde. */
export function useScopedAction<A extends unknown[], T>(action: ScopedAction<A, T>): (...args: A) => Promise<ActionResult<T>> {
  const scope = useFormScope();
  return useMemo(() => bind(action, scope), [action, scope]);
}

export function useScopedActions<R extends Record<string, ScopedAction<never, unknown>>>(actions: R | undefined): { [K in keyof R]: Unscoped<R[K]> } | undefined {
  const scope = useFormScope();
  return useMemo(() => (actions
    ? Object.fromEntries(Object.entries(actions).map(([k, a]) => [k, bind(a as ScopedAction<unknown[], unknown>, scope)])) as { [K in keyof R]: Unscoped<R[K]> }
    : undefined), [actions, scope]);
}

/** Sendet an eine Action; bei Erfolg `then`, sonst der Code an `fail` (auch bei einem Fehler der Verbindung). */
export async function callAction<T>(run: () => Promise<ActionResult<T>>, then: (data: T) => void, fail: (code: string) => void): Promise<void> {
  let result: ActionResult<T>;
  try { result = await run(); } catch { result = { ok: false, code: 'unknown' }; }
  if (result.ok) then(result.data); else fail(result.code);
}
