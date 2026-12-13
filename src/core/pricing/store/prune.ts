import type { Db } from '../../db/client';
import { isBrokenPriceFile, openPriceFileWrite, priceFileBytes } from '../../db/prices/file';
import { priceFiles } from '../../db/prices/files';
import { outsideBytes, pruneOutside } from '../../db/prices/prune';
import { gameModules } from '../../modules/games';
import { keptSeries, type PriceProfile } from '../visibility';
import type { FileRelease } from './files';

// Profilwechsel abwärts (Spec Preise §2): Rückfrage mit der frei werdenden Größe, Löschen nur auf Bestätigung, exklusiv im Worker.
export type PruneGame = { gameId: string; bytes: number };

/** Geschätzte Größe außerhalb des Umfangs von `profile`, je Spiel mit Preisdatei; über die nur lesenden Verbindungen der App. */
export function outsideScopeBytes(main: Db, dir: string, profile: PriceProfile): PruneGame[] {
  const games: PruneGame[] = [];
  for (const { manifest } of gameModules()) {
    const keep = keptSeries(main, manifest, profile); if (!keep) continue;
    const file = priceFiles(dir).read(manifest.id); if (!file) continue;
    try { games.push({ gameId: manifest.id, bytes: outsideBytes(file, keep) }); } catch { /* Unlesbar: Health meldet „broken“; nichts zu schätzen. */ }
  }
  return games;
}

/** Löscht in jeder Preisdatei alles außerhalb des Umfangs von `profile` und gibt die frei gewordenen Byte je Spiel zurück. */
export async function pruneOutsideScope(main: Db, dir: string, profile: PriceProfile, files: FileRelease): Promise<{ games: PruneGame[] }> {
  const games: PruneGame[] = [];
  for (const { manifest } of gameModules()) {
    const before = priceFileBytes(dir, manifest.id); const keep = keptSeries(main, manifest, profile);
    if (before === null || !keep) continue;
    await files.release(manifest.id);
    try {
      const file = openPriceFileWrite(dir, manifest.id);
      try { pruneOutside(file, keep); } finally { file.close(); }
    } catch (error) { if (!isBrokenPriceFile(error)) throw error; continue; } // Beschädigt: der nächste Abruf legt sie in Quarantäne.
    finally { await files.reacquire(manifest.id); }
    games.push({ gameId: manifest.id, bytes: Math.max(0, before - (priceFileBytes(dir, manifest.id) ?? 0)) });
  }
  return { games };
}
