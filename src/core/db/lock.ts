import { accessSync, constants, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';

export class DataDirNotWritableError extends Error {
  constructor(dataDir: string) {
    super(`${dataDir} nicht beschreibbar`);
    this.name = 'DataDirNotWritableError';
  }
}
export class InstanceLockedError extends Error {
  constructor() {
    super('Datenordner wird bereits von einer anderen Packbinder-Instanz verwendet');
    this.name = 'InstanceLockedError';
  }
}
export type InstanceLock = { release(): Promise<void> };

// better-sqlite3 schließt eine Verbindung, sobald die GC sie einsammelt, und gibt damit die Sperre frei.
// Das Modul hält jede gehaltene Sperre selbst, damit sie nicht an der Referenz des Aufrufers hängt.
const heldLocks = new Set<Database.Database>();

export function ensureWritableDataDir(dataDir: string): void {
  try {
    mkdirSync(dataDir, { recursive: true });
    accessSync(dataDir, constants.R_OK | constants.W_OK | constants.X_OK);
  } catch {
    throw new DataDirNotWritableError(dataDir);
  }
}

export async function acquireInstanceLock(dataDir: string): Promise<InstanceLock> {
  ensureWritableDataDir(dataDir);
  let connection: Database.Database | undefined;
  try {
    connection = new Database(join(dataDir, 'packbinder.lock'), { timeout: 0 });
    connection.pragma('locking_mode = EXCLUSIVE');
    connection.exec('BEGIN EXCLUSIVE');
  } catch (error) {
    connection?.close();
    if (error instanceof Database.SqliteError && ['SQLITE_BUSY', 'SQLITE_LOCKED'].includes(error.code)) {
      throw new InstanceLockedError();
    }
    throw error;
  }
  const held = connection;
  heldLocks.add(held);
  return {
    async release() {
      heldLocks.delete(held);
      if (held.open) {
        held.exec('ROLLBACK');
        held.close();
      }
    },
  };
}
