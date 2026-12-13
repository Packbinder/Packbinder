import { openPriceFileRead, type PriceDb } from './file';

// Dateiverwalter der App (Spec Preise §4.1): je Preisdatei höchstens eine nur lesende Verbindung, geschlossen auf
// Signal des Workers (Quarantäne, Löschen) und gesperrt, bis der Worker die Datei wieder freigibt.
export type PriceFiles = {
  read(gameId: string): PriceDb | null;
  release(gameId: string): void;
  reacquire(gameId: string): void;
  /** Der Worker hält die Datei exklusiv (Quarantäne, Löschen). */
  released(gameId: string): boolean;
  /** Ein Lesefehler (beschädigte Seite, Schema) hat die Datei unbrauchbar gemacht: Verbindung zu, kein Lesen mehr, bis der
   * Worker sie übernommen hat (`reacquire`). */
  markBroken(gameId: string): void;
  broken(gameId: string): boolean;
  closeAll(): void;
};
const registryKey = Symbol.for('packbinder.priceFiles');
const state = globalThis as typeof globalThis & { [registryKey]?: Map<string, PriceFiles> };
function registry() { return state[registryKey] ??= new Map(); }

function createPriceFiles(dir: string): PriceFiles {
  const open = new Map<string, PriceDb>(); const blocked = new Set<string>(); const unreadable = new Set<string>();
  function close(gameId: string) { const db = open.get(gameId); open.delete(gameId); if (db?.open) db.close(); }
  return {
    read(gameId) {
      if (blocked.has(gameId) || unreadable.has(gameId)) return null;
      const cached = open.get(gameId); if (cached?.open) return cached;
      const db = openPriceFileRead(dir, gameId); if (db) open.set(gameId, db);
      return db;
    },
    release(gameId) { blocked.add(gameId); close(gameId); },
    reacquire(gameId) { blocked.delete(gameId); unreadable.delete(gameId); },
    released(gameId) { return blocked.has(gameId); },
    markBroken(gameId) { unreadable.add(gameId); close(gameId); },
    broken(gameId) { return unreadable.has(gameId); },
    closeAll() { for (const gameId of [...open.keys()]) close(gameId); },
  };
}
export function priceFiles(dir: string): PriceFiles {
  let files = registry().get(dir);
  if (!files) { files = createPriceFiles(dir); registry().set(dir, files); }
  return files;
}
export function closePriceFiles(dir: string): void { registry().get(dir)?.closeAll(); registry().delete(dir); }
