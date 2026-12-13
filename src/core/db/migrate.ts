import { initializeAddons } from './addon-migrate';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import type { Db } from './client';

export async function runMigrations(db: Db, opts: { migrationsDir: string }): Promise<{ applied: string[] }> {
  const migrations = readMigrationFiles({ migrationsFolder: opts.migrationsDir });
  const journal = JSON.parse(readFileSync(join(opts.migrationsDir, 'meta/_journal.json'), 'utf8')) as { entries: { tag: string }[] };
  const c = db.$client;
  // Rebuilds need FK enforcement off before BEGIN; validate the entire pending batch before COMMIT.
  // Keep Drizzle's journal format and execute statements through prepare (also used by crash tests).
  c.pragma('foreign_keys = OFF');
  try {
    c.exec('BEGIN IMMEDIATE');
    c.prepare('CREATE TABLE IF NOT EXISTS __drizzle_migrations (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at numeric)').run();
    const last = c.prepare('SELECT created_at FROM __drizzle_migrations ORDER BY created_at DESC LIMIT 1').get() as { created_at: number } | undefined;
    const applied: string[] = [];
    for (const [index, migration] of migrations.entries()) {
      if (last && Number(last.created_at) >= migration.folderMillis) continue;
      for (const statement of migration.sql) if (statement.trim()) c.prepare(statement).run();
      c.prepare('INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)').run(migration.hash, migration.folderMillis);
      applied.push(journal.entries[index].tag);
    }
    if ((c.pragma('foreign_key_check') as unknown[]).length) throw new Error('Migration: verwaiste Fremdschlüssel (foreign_key_check)');
    c.exec('COMMIT');
    await initializeAddons(db);
    return { applied };
  } catch (error) {
    if (c.inTransaction) c.exec('ROLLBACK');
    throw error;
  } finally {
    c.pragma('foreign_keys = ON');
    if (c.pragma('foreign_keys', { simple: true }) !== 1) throw new Error('Migration: foreign_keys nicht aktiv');
  }
}
/** Noch nicht angewandte Migrationen, ohne die Datenbank zu ändern (Betreiber-Befehle bei gestoppter App migrieren nicht selbst). */
export function pendingMigrations(db: Db, opts: { migrationsDir: string }): string[] {
  const migrations = readMigrationFiles({ migrationsFolder: opts.migrationsDir });
  const journal = JSON.parse(readFileSync(join(opts.migrationsDir, 'meta/_journal.json'), 'utf8')) as { entries: { tag: string }[] };
  const c = db.$client;
  const table = c.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = '__drizzle_migrations'").get();
  const last = table ? c.prepare('SELECT created_at FROM __drizzle_migrations ORDER BY created_at DESC LIMIT 1').get() as { created_at: number } | undefined : undefined;
  return migrations.flatMap((migration, index) => last && Number(last.created_at) >= migration.folderMillis ? [] : [journal.entries[index].tag]);
}
