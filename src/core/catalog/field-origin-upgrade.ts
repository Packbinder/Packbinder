import { eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import { catalogItem } from '../db/schema/catalog';
import { runInTransaction } from '../db/tx';
import { itemFieldOrigin } from './fields';
import { canonicalHash } from './records';

// Upgrade stored provenance only; catalog content, keys and timestamps stay untouched.
export function upgradeFieldOrigins(db: Db): void {
  runInTransaction(db, tx => {
    for (const row of tx.select({ id: catalogItem.id, origin: catalogItem.fieldOrigin }).from(catalogItem).all()) {
      const fieldOrigin = itemFieldOrigin(row.origin);
      if (canonicalHash(fieldOrigin) !== canonicalHash(row.origin)) tx.update(catalogItem).set({ fieldOrigin }).where(eq(catalogItem.id, row.id)).run();
    }
  });
}
