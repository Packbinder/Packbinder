import { eq } from 'drizzle-orm';
import { catalogGame } from '../db/schema/catalog';
import { workerQueue } from '../jobs/queue';
import { lastSuccessfulRun, type Scheduler } from '../jobs/scheduler';
import { runPriceDeleteInWorker, runPricePruneInWorker, runPricesInWorker, runSnapshotInWorker } from '../catalog/worker-client';
import type { PriceProfile } from './visibility';
import { snapshotAccounts } from '../userdata/instance/snapshot';
/** Gesamtfrist des Preis-Laufs samt Tagesstand (#94); danach endet er mit `DEADLINE`, der Tagesstand kommt dann vom Abendlauf. */
export const PRICE_SYNC_DEADLINE_MS = 2 * 3_600_000;
export function registerPricingJobs(scheduler: Scheduler): void {
  // Eine Queue für alle Worker-Läufe (Preise samt abschließendem Tagesstand, Katalog), siehe `workerQueue`.
  const serial = workerQueue(scheduler);
  scheduler.register({ id: 'price-sync', cron: '41 6 * * *', scope: 'instance', catchUp: true,
    async isDue(db, slot) {
      if (!db.select().from(catalogGame).where(eq(catalogGame.enabled, true)).limit(1).get()) return false;
      const last = await lastSuccessfulRun(db, 'price-sync'); return !last || last < slot;
    },
    async run({ input, signal }) {
      const gameId = (input as { gameId?: string } | undefined)?.gameId;
      // Die Frist beginnt erst, wenn der Lauf in der Queue an der Reihe ist (Gegenlesen PR #108).
      return serial(signal, () => runPricesInWorker(gameId, signal, Date.now() + PRICE_SYNC_DEADLINE_MS));
    },
  });
  scheduler.register({ id: 'collection-snapshot', cron: '53 22 * * *', scope: 'instance', catchUp: true,
    async isDue(db, slot) { if (!snapshotAccounts(db).length) return false; const last = await lastSuccessfulRun(db, 'collection-snapshot'); return !last || last < slot; },
    async run({ signal }) { return serial(signal, () => runSnapshotInWorker(signal)); },
  });
  // Nur auf Anforderung der Verwaltung (`deleteGamePrices`), nie nach Zeitplan; in derselben Warteschlange wie der Abruf.
  scheduler.register({ id: 'price-delete', cron: '37 3 * * *', scope: 'instance', catchUp: false, schedule: false,
    async run({ input, signal }) { return serial(signal, () => runPriceDeleteInWorker((input as { gameId: string }).gameId, signal)); },
  });
  // Profilwechsel abwärts mit Bestätigung (`changePriceProfile`), ebenfalls nur auf Anforderung und in derselben Warteschlange.
  scheduler.register({ id: 'price-prune', cron: '43 3 * * *', scope: 'instance', catchUp: false, schedule: false,
    async run({ input, signal }) { return serial(signal, () => runPricePruneInWorker((input as { profile: PriceProfile }).profile, signal)); },
  });
}
