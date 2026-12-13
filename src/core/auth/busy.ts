import { APIError } from 'better-auth/api';
import type { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { isDatabaseBusy } from '../db/errors';
// Better Auth's signup catches raw adapter errors and turns them into HTTP 422.
// Convert before that boundary so retryable SQLite contention remains HTTP 503.
export function withBusyErrors(factory: ReturnType<typeof drizzleAdapter>): ReturnType<typeof drizzleAdapter> {
  return options => {
    const adapter = factory(options);
    // Wrap in place: Better Auth's no-transaction fallback closes over this very adapter.
    for (const key of Object.keys(adapter)) {
      const original = Reflect.get(adapter, key);
      if (typeof original !== 'function') continue;
      Reflect.set(adapter, key, async (...args: unknown[]) => {
        try { return await Reflect.apply(original, adapter, args); }
        catch (error) {
          if (isDatabaseBusy(error)) throw APIError.from('SERVICE_UNAVAILABLE', { code: 'DB_BUSY', message: 'Datenbank beschäftigt, bitte erneut versuchen' });
          throw error;
        }
      });
    }
    return adapter;
  };
}
