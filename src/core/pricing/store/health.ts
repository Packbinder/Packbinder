import { eq } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { pendingQuarantine, priceFileBytes, pricesDirFor, readQuarantineHistory, removePriceFile } from '../../db/prices/file';
import { priceFiles } from '../../db/prices/files';
import { okImportSince } from '../../db/prices/read';
import { catalogGame } from '../../db/schema/catalog';
import type { FileRelease } from './files';
import { hasLegacyPoints } from './legacy';
import { pricesMigrated } from './markers';

// Zustand der Preisdateien für /api/health und die Verwaltung (Spec Preise §4.6).
export type PriceFileState = 'ok' | 'missing' | 'broken' | 'rebuilding' | 'migrating';

/**
 * Je eingeschaltetem Spiel: `migrating`, solange es noch über `price_point` liest; `rebuilding`, solange der Worker die Datei
 * exklusiv hält, eine Quarantäne noch nicht abgeschlossen ist oder danach noch kein `ok`-Import kam; `broken`, wenn sie nicht
 * lesbar ist oder ein Leser auf einen Fehler gestoßen ist (bis der Worker sie übernimmt); `missing` ohne Datei.
 * `degraded`: mindestens ein Spiel ohne nutzbare Preise (`missing`, `broken`, `rebuilding`); `migrating` liest weiter.
 */
export function priceHealth(main: Db): { prices: Record<string, PriceFileState>; degraded: boolean } {
  const dir = pricesDirFor(main); const files = priceFiles(dir); const legacy = hasLegacyPoints(main);
  const prices: Record<string, PriceFileState> = {};
  for (const { id } of main.select({ id: catalogGame.id }).from(catalogGame).where(eq(catalogGame.enabled, true)).orderBy(catalogGame.id).all()) {
    prices[id] = (() => {
      if (legacy && !pricesMigrated(main, id)) return 'migrating';
      if (files.released(id) || pendingQuarantine(dir, id)) return 'rebuilding';
      if (files.broken(id)) return 'broken';
      if (priceFileBytes(dir, id) === null) return 'missing';
      const db = files.read(id); if (!db) return 'broken';
      try { const last = readQuarantineHistory(db).at(-1); return last && !okImportSince(db, last.at) ? 'rebuilding' : 'ok'; }
      catch { return 'broken'; }
    })();
  }
  return { prices, degraded: Object.values(prices).some(state => state !== 'ok' && state !== 'migrating') };
}

/** Preisdaten eines Spiels löschen, exklusiv im Worker: erst schließt die App ihre Verbindungen, dann geht die Datei samt WAL/SHM. */
export async function deletePriceData(dir: string, gameId: string, files: FileRelease): Promise<{ gameId: string; bytes: number }> {
  await files.release(gameId);
  try { return { gameId, bytes: removePriceFile(dir, gameId) }; } finally { await files.reacquire(gameId); }
}
