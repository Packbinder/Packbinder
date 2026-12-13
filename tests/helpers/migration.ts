import type { Db } from '../../src/core/db/client';

/** Stand aller Tabellen vor einer Migration (Name, Spalten, Zeilen); die Prüfung danach trägt die Ausnahmen der jeweiligen Migration. */
export function tableSnapshot(db: Db): { name: string; columns: string[]; rows: unknown[] }[] {
  const tables = db.$client.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[];
  return tables.map(({ name }) => ({ name, columns: (db.$client.pragma(`table_info("${name}")`) as { name: string }[]).map(c => c.name), rows: db.$client.prepare(`SELECT * FROM "${name}"`).all() }));
}
