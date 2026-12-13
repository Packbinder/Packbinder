import { headers } from 'next/headers';
import { unstable_rethrow } from 'next/navigation';
import { requireAdmin, requireUser, type UserContext } from '@/core/auth/context';
import { formScope } from '@/core/auth/form-scope';
import { toFailure, type ActionResult } from './errors';

type Handler<A extends unknown[], T> = (ctx: UserContext, ...args: A) => Promise<T>;

/** Server Action mit Nutzerkontext: erstes Argument ist die Kontokennung, mit der das Formular gerendert wurde. */
export type ScopedAction<A extends unknown[], T> = (scope: string, ...args: A) => Promise<ActionResult<T>>;

function wrap<A extends unknown[], T>(resolve: (h: Headers) => Promise<UserContext>, fn: Handler<A, T>): ScopedAction<A, T> {
  return async (scope: string, ...args: A): Promise<ActionResult<T>> => {
    try {
      const ctx = await resolve(await headers());
      // Nachbesserung PR #38 (high): Ein Formular, das für ein anderes Konto gerendert wurde (anderer Tab, neue Anmeldung),
      // schreibt nie in das Konto dieser Sitzung. Fehlt die Kennung, gilt dasselbe; der Kern wird nicht aufgerufen.
      if (typeof scope !== 'string' || scope !== await formScope(ctx.userId)) return { ok: false, code: 'ACCOUNT_CHANGED' };
      return { ok: true, data: await fn(ctx, ...args) };
    } catch (error) {
      // Weiterleitungen und notFound() von Next.js sind keine Fehler.
      unstable_rethrow(error);
      return toFailure(error);
    }
  };
}

/** Server Action mit `UserContext` aus der Sitzung; ohne Sitzung `UNAUTHORIZED`. */
export function userAction<A extends unknown[], T>(fn: Handler<A, T>) {
  return wrap(requireUser, fn);
}

/** Server Action nur für Admins (`FORBIDDEN` sonst). */
export function adminAction<A extends unknown[], T>(fn: Handler<A, T>) {
  return wrap(requireAdmin, fn);
}

/** Ohne Nutzerkontext, ausschließlich für Anmeldung und Registrierung (Plan M5, A3; Gate in action.test.ts). */
export function publicAction<A extends unknown[], T>(fn: (...args: A) => Promise<T>) {
  return async (...args: A): Promise<ActionResult<T>> => {
    try {
      return { ok: true, data: await fn(...args) };
    } catch (error) {
      unstable_rethrow(error);
      return toFailure(error);
    }
  };
}
