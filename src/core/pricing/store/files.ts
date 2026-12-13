import { clearPendingQuarantine, isBrokenPriceFile, openPriceFileWrite, pendingQuarantine, quarantinePriceFile, type PriceDb, type QuarantineEntry } from '../../db/prices/file';
import { priceFiles } from '../../db/prices/files';

/** Signal an die App: Verbindungen zu einer Preisdatei schließen und bis `reacquire` nicht wieder öffnen (Spec Preise §4.6). */
export type FileRelease = { release(gameId: string): Promise<void>; reacquire(gameId: string): Promise<void> };
/** Im selben Thread (Tests, Skripte): der Dateiverwalter dieses Prozesses. Im Worker geht das Signal über den Elternthread. */
export function localFileRelease(dir: string): FileRelease {
  return { async release(gameId) { priceFiles(dir).release(gameId); }, async reacquire(gameId) { priceFiles(dir).reacquire(gameId); } };
}

/**
 * Schreibende Verbindung des Workers für einen Import. Eine beschädigte Datei wird exklusiv übernommen: erst schließt die
 * App ihre Verbindungen, dann wandert die Datei samt WAL/SHM in die Quarantäne, eine neue entsteht mit Eintrag in
 * `meta.quarantine_history`. Belegt, fehlende Rechte oder voller Datenträger werfen unverändert (gemeldet, später wiederholt).
 */
export async function openForImport(dir: string, gameId: string, opts: { files?: FileRelease; now?: Date } = {}): Promise<{ db: PriceDb; quarantined: QuarantineEntry | null }> {
  // Eine abgebrochene Quarantäne (Datei schon verschoben) wird hier abgeschlossen: Eintrag in die (neue) Datei, Vermerk weg.
  const pending = pendingQuarantine(dir, gameId);
  try {
    const db = openPriceFileWrite(dir, gameId, pending ? { quarantined: pending } : {});
    if (pending) clearPendingQuarantine(dir, gameId);
    return { db, quarantined: pending };
  } catch (error) { if (!isBrokenPriceFile(error)) throw error; }
  const files = opts.files ?? localFileRelease(dir); const now = opts.now ?? new Date();
  await files.release(gameId);
  try {
    const file = quarantinePriceFile(dir, gameId, now); const quarantined = { at: now.toISOString(), file };
    const db = openPriceFileWrite(dir, gameId, { quarantined }); clearPendingQuarantine(dir, gameId);
    return { db, quarantined };
  } finally { await files.reacquire(gameId); }
}

// Signal zwischen Worker und App-Thread: der Worker fragt, der Elternthread schließt bzw. gibt frei und bestätigt.
export type FileRequest = { id: number; type: 'release' | 'reacquire'; gameId: string };
type Port = { postMessage(message: unknown): void; on(event: 'message', fn: (message: unknown) => void): unknown; off(event: 'message', fn: (message: unknown) => void): unknown };
export function fileRequestOf(message: unknown): FileRequest | null {
  const r = (message as { filesRequest?: FileRequest } | null)?.filesRequest;
  return r && typeof r.id === 'number' && (r.type === 'release' || r.type === 'reacquire') && typeof r.gameId === 'string' ? r : null;
}
/** Elternseite: Anfrage des Workers mit dem Dateiverwalter dieses Threads ausführen. */
export function answerFileRequest(dir: string, request: FileRequest): void { priceFiles(dir)[request.type](request.gameId); }
/** Worker-Seite: fragt über den Port und wartet auf die Bestätigung; ohne Antwort ein Fehler (gemeldet, wiederholt), nie eine Quarantäne trotz offener Verbindungen. */
export function workerFileRelease(port: Port, opts: { timeoutMs?: number; local?: FileRelease } = {}): FileRelease {
  let next = 0;
  const ask = (type: FileRequest['type'], gameId: string) => new Promise<void>((resolve, reject) => {
    const id = ++next;
    const done = (error?: Error) => { clearTimeout(timer); port.off('message', onMessage); if (error) reject(error); else resolve(); };
    const onMessage = (message: unknown) => { if ((message as { filesAck?: number } | null)?.filesAck === id) done(); };
    const timer = setTimeout(() => done(Object.assign(new Error(`Keine Antwort der App auf ${type} ${gameId}`), { code: 'PRICES_RELEASE_TIMEOUT' })), opts.timeoutMs ?? 30_000);
    port.on('message', onMessage); port.postMessage({ filesRequest: { id, type, gameId } });
  });
  return {
    async release(gameId) { await opts.local?.release(gameId); await ask('release', gameId); },
    async reacquire(gameId) { await ask('reacquire', gameId); await opts.local?.reacquire(gameId); },
  };
}
