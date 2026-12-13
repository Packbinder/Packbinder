import { getRuntime } from '../runtime';
import { apiError } from './errors';
import type { UserContext } from './types';

export type { UserContext } from './types';

// Die Rolle kommt aus der Sitzung, die Better Auth bei jedem Aufruf frisch aus der Datenbank liest.
export async function requireUser(headers: Headers): Promise<UserContext> {
  const session = await getRuntime().auth.api.getSession({ headers });
  if (!session) throw apiError('UNAUTHORIZED');
  return { userId: session.user.id, role: session.user.role === 'admin' ? 'admin' : 'user' };
}

export async function requireAdmin(headers: Headers): Promise<UserContext> {
  const ctx = await requireUser(headers);
  if (ctx.role !== 'admin') throw apiError('FORBIDDEN');
  return ctx;
}
