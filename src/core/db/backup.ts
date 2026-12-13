import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';
// Reopen the closed source read-only: SQLite's online backup API still needs a connection.
export async function backupDatabase(source: string, target: string): Promise<void> {
  await mkdir(dirname(target), { recursive: true });
  const connection = new Database(source, { readonly: true });
  try { await connection.backup(target); } finally { connection.close(); }
}
