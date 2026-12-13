import { join } from 'node:path';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { DataDirNotWritableError, ensureWritableDataDir } from './lock';
import { pricesDirFor } from './prices/file';
import { closePriceFiles } from './prices/files';

export type Db = ReturnType<typeof drizzle>;

export async function openDatabase(dataDir: string): Promise<Db> {
  ensureWritableDataDir(dataDir);
  let connection: Database.Database | undefined;
  try {
    connection = new Database(join(dataDir, 'packbinder.sqlite'));
    connection.pragma('busy_timeout = 5000');
    connection.pragma('journal_mode = WAL');
    connection.pragma('foreign_keys = ON');
    return drizzle(connection);
  } catch (error) {
    connection?.close();
    if (error instanceof Database.SqliteError && ['SQLITE_CANTOPEN', 'SQLITE_READONLY'].includes(error.code)) {
      throw new DataDirNotWritableError(dataDir);
    }
    throw error;
  }
}

export async function closeDatabase(db: Db): Promise<void> {
  // Die nur lesenden Verbindungen zu den Preisdateien gehören zum selben Datenordner.
  if (db.$client.name) closePriceFiles(pricesDirFor(db));
  if (db.$client.open) db.$client.close();
}
