import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import type { Db } from './client';
import { addonState } from './schema/addons';
import { runInTransaction } from './tx';
import { registeredAddons, registerAddonTables } from '../addons/registry';
import { addonDdl } from './addon-sql';

export async function initializeAddons(db: Db): Promise<void> {
  registerAddonTables();
  for (const { addon, migrationsDir } of registeredAddons()) {
    const m = addon.manifest;
    runInTransaction(db, tx => {
      const previous = tx.select().from(addonState).where(eq(addonState.addonId, m.id)).get();
      if (previous?.migratedVersion === m.version) return;
      // A manifest version is the applied migration prefix. Previously executed files are tracked separately.
      const applied = new Set<string>(JSON.parse((tx.$client.prepare('SELECT value FROM instance_meta WHERE key=?').get(`addon:${m.id}:migrations`) as { value: string } | undefined)?.value ?? '[]'));
      const files = existsSync(migrationsDir) ? readdirSync(migrationsDir).filter(f => /^\d+_[a-z0-9_-]+\.sql$/.test(f)).sort() : [];
      const schema = () => tx.$client.prepare('SELECT type,name,tbl_name,sql FROM sqlite_master').all() as { type: string; name: string; tbl_name: string; sql: string | null }[];
      const before = new Map(schema().map(row => [`${row.type}:${row.name}`, row]));
      const ownTables = new Set(m.tables.map(table => table.name)); const prefix = `addon_${m.id}_`;
      for (const file of files) if (!applied.has(file)) {
        const statements = addonDdl(readFileSync(join(migrationsDir, file), 'utf8'), m.id, ownTables);
        for (const statement of statements) {
          if (statement.dropIndex) {
            const index = tx.$client.prepare("SELECT tbl_name FROM sqlite_master WHERE type='index' AND name=?").get(statement.dropIndex) as { tbl_name: string } | undefined;
            if (index && !ownTables.has(index.tbl_name)) throw new Error('Addon-Migration: fremder Index');
          }
          tx.$client.prepare(statement.sql).run();
        }
        applied.add(file);
      }
      const after = new Map(schema().map(row => [`${row.type}:${row.name}`, row]));
      for (const key of new Set([...before.keys(), ...after.keys()])) {
        const previous = before.get(key); const current = after.get(key);
        if (JSON.stringify(previous) === JSON.stringify(current)) continue;
        const row = current ?? previous!;
        // SQLite names implicit PK/UNIQUE indexes itself; they still must belong to an own table.
        const implicitIndex = row.type === 'index' && row.sql === null && row.name.startsWith(`sqlite_autoindex_${row.tbl_name}_`);
        if (!ownTables.has(row.tbl_name) || !(row.type === 'table' && row.name.startsWith(prefix) || row.type === 'index' && (row.name.startsWith(prefix) || implicitIndex)))
          throw new Error(`Addon-Migration: unzulässiges Schemaobjekt ${row.type} ${row.name}`);
      }
      for (const table of m.tables) {
        const columns = tx.$client.pragma(`table_info("${table.name}")`) as { name: string; pk: number; type: string; notnull: number }[];
        if (!columns.some(c => c.name === 'id' && c.pk === 1 && c.type.toUpperCase() === 'TEXT') || !columns.some(c => c.name === table.userColumn && c.notnull)) throw new Error(`Addon-Tabelle braucht id TEXT PRIMARY KEY und Nutzerspalte: ${table.name}`);
      }
      if ((tx.$client.pragma('foreign_key_check') as unknown[]).length) throw new Error('Addon-Migration: Fremdschlüssel');
      tx.$client.prepare('INSERT INTO instance_meta(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(`addon:${m.id}:migrations`, JSON.stringify([...applied]));
      tx.insert(addonState).values({ addonId: m.id, migratedVersion: m.version, enabled: false }).onConflictDoUpdate({ target: addonState.addonId, set: { migratedVersion: m.version } }).run();
    });
  }
}
