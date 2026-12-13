import type { Db } from '../../db/client';
import { user } from '../../db/schema/auth';
export function jobAccounts(tx: Db) {
  return tx.select({ userId: user.id, role: user.role }).from(user).orderBy(user.id).all().map(row => ({ userId: row.userId, role: row.role === 'admin' ? 'admin' as const : 'user' as const, db: tx }));
}
