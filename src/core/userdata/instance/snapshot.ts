import { and, eq } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { user } from '../../db/schema/auth';
import { collectionSnapshot } from '../../db/schema/pricing';
import { collectionValueSync } from '../../pricing/value';
export function snapshotAccounts(tx: Db): string[] { return tx.select({ id: user.id }).from(user).orderBy(user.id).all().map(u => u.id); }
export function snapshotValues(tx: Db, userId: string, opts: { now: Date; timezone: string; maxAgeDays: number }) {
  return collectionValueSync({ userId, role: 'user', db: tx }, {}, opts);
}
export function hasRestoredSnapshot(tx: Db, userId: string, day: string): boolean {
  return Boolean(tx.select().from(collectionSnapshot).where(and(eq(collectionSnapshot.userId, userId), eq(collectionSnapshot.day, day), eq(collectionSnapshot.origin, 'restored'))).limit(1).get());
}
export function replaceSnapshotDay(tx: Db, userId: string, day: string, rows: (typeof collectionSnapshot.$inferInsert)[]): boolean {
  if (hasRestoredSnapshot(tx, userId, day)) return false;
  // Deletion also removes groups that no longer have any entries.
  tx.delete(collectionSnapshot).where(and(eq(collectionSnapshot.userId, userId), eq(collectionSnapshot.day, day), eq(collectionSnapshot.origin, 'job'))).run();
  for (const row of rows) {
    if (row.userId !== userId || row.day !== day || row.origin !== 'job') throw Error('Ungültiger Tagesstand');
    tx.insert(collectionSnapshot).values(row).run();
  }
  return true;
}
