import type { Db } from '../db/client';
import { workerQueue } from '../jobs/queue';
import { lastSuccessfulRun, type Scheduler } from '../jobs/scheduler';
import { deleteUserRows } from './account';
import { UNVERIFIED_ACCOUNT_MAX_AGE_MS } from './email-verification';

/** Nicht bestätigte Registrierungen bleiben sieben Tage und mindestens bis zum Ablauf ihres letzten Links. */
function staleUnverified(db: Db, now: number): { id: string }[] {
  return db.$client.prepare("SELECT id FROM user WHERE email_verified = 0 AND created_at < ? AND NOT EXISTS (SELECT 1 FROM verification WHERE value = user.id AND identifier LIKE 'verify-email:%' AND expires_at > ?)").all(now - UNVERIFIED_ACCOUNT_MAX_AGE_MS, now) as { id: string }[];
}
export function cleanupAuth(db: Db, now: number) {
  return db.$client.transaction(() => {
    const verifications = db.$client.prepare('DELETE FROM verification WHERE expires_at <= ?').run(now).changes;
    const sessions = db.$client.prepare('DELETE FROM session WHERE expires_at <= ?').run(now).changes;
    const users = staleUnverified(db, now);
    for (const { id } of users) deleteUserRows(db, id);
    return { verifications, sessions, users: users.length };
  }).immediate();
}
export function registerAuthCleanup(scheduler: Scheduler) {
  const serial = workerQueue(scheduler);
  scheduler.register({ id: 'auth-cleanup', cron: '23 4 * * *', scope: 'instance', catchUp: true,
    async isDue(db, slot) {
      const last = await lastSuccessfulRun(db, 'auth-cleanup');
      if (last && last >= slot) return false;
      const now = Date.now();
      return !!db.$client.prepare('SELECT 1 FROM verification WHERE expires_at <= ? UNION ALL SELECT 1 FROM session WHERE expires_at <= ? LIMIT 1').get(now, now) || staleUnverified(db, now).length > 0;
    },
    async run({ db, now, signal }) { return serial(signal, async () => cleanupAuth(db, now.getTime())); },
  });
}
