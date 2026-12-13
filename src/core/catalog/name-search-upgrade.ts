import { eq, isNotNull } from 'drizzle-orm';
import type { Db } from '../db/client';
import { catalogItem } from '../db/schema/catalog';
import { runInTransaction } from '../db/tx';
import { itemSearchText } from './records';

// Paketimporte vor der Katalog-Ansicht legten nur den englischen Namen ins Suchfeld. Beim Start idempotent nachziehen:
// nur Objekte mit deutschem Namen, deren Suchfeld ihn noch nicht trägt; Inhalte und Zeitstempel bleiben unverändert.
export function upgradeNameSearch(db: Db): number {
  return runInTransaction(db, tx => {
    let changed = 0;
    for (const row of tx.select({ id: catalogItem.id, nameEn: catalogItem.nameEn, nameDe: catalogItem.nameDe, nameSearch: catalogItem.nameSearch }).from(catalogItem).where(isNotNull(catalogItem.nameDe)).all()) {
      const nameSearch = itemSearchText(row.nameEn, row.nameDe);
      if (row.nameSearch !== nameSearch) { tx.update(catalogItem).set({ nameSearch }).where(eq(catalogItem.id, row.id)).run(); changed++; }
    }
    return changed;
  });
}
