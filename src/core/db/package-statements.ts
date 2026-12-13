import { getTableColumns, getTableName, type InferSelectModel } from 'drizzle-orm';
import type { SQLiteColumn } from 'drizzle-orm/sqlite-core';
import type { Statement } from 'better-sqlite3';
import type { Db } from './client';
import * as schema from './schema/catalog';
type PackageTable = typeof schema.catalogSet | typeof schema.catalogItem | typeof schema.catalogSetKey | typeof schema.catalogSourceKey | typeof schema.catalogPriceKey | typeof schema.catalogSetImport | typeof schema.catalogAlias | typeof schema.catalogSetAlias | typeof schema.catalogPackageKey | typeof schema.catalogPackageRevocation | typeof schema.catalogPackageConflict | typeof schema.catalogCorrection;
// One cache per batch (instance) or game (builder), never a cache of database rows.
// Schema column codecs keep JSON/default handling identical to Drizzle's regular writes.
export function createPackageStatements(db: Db) {
  const statements = new Map<string, Statement>();
  function statement(sql: string) {
    let prepared = statements.get(sql);
    if (!prepared) { prepared = db.$client.prepare(sql); statements.set(sql, prepared); }
    return prepared;
  }
  function table<T extends PackageTable>(table: T) {
    const columns: Record<string, SQLiteColumn> = getTableColumns(table); const name = `"${getTableName(table)}"`;
    const column = (key: string) => `"${columns[key as keyof typeof columns].name}"`;
    const selection = Object.entries(columns).map(([key, col]) => `"${col.name}" AS "${key}"`).join(',');
    function decode(row: unknown): InferSelectModel<T> | undefined {
      if (!row) return undefined;
      return Object.fromEntries(Object.entries(row).map(([key, value]) => [key, value === null ? null : columns[key as keyof typeof columns].mapFromDriverValue(value)])) as InferSelectModel<T>;
    }
    const encode = (key: string, value: unknown) => value === null ? null : columns[key as keyof typeof columns].mapToDriverValue(value as never);
    return {
      has: (where: string, ...args: unknown[]) => statement(`SELECT 1 FROM ${name} WHERE ${where} LIMIT 1`).get(...args) !== undefined,
      get: (where: string, ...args: unknown[]) => decode(statement(`SELECT ${selection} FROM ${name} WHERE ${where}`).get(...args)),
      all: (where: string, ...args: unknown[]) => statement(`SELECT ${selection} FROM ${name} WHERE ${where}`).all(...args).map(row => decode(row)!),
      insert(values: Record<string, unknown>, conflict?: 'ignore' | { target: string[]; update: string[] }) {
        const keys = Object.keys(values).filter(key => Object.hasOwn(columns, key) && values[key] !== undefined);
        const suffix = !conflict ? '' : conflict === 'ignore' ? ' ON CONFLICT DO NOTHING' : ` ON CONFLICT (${conflict.target.map(column).join(',')}) DO UPDATE SET ${conflict.update.map(key => `${column(key)}=excluded.${column(key)}`).join(',')}`;
        statement(`INSERT INTO ${name} (${keys.map(column).join(',')}) VALUES (${keys.map(() => '?').join(',')})${suffix}`).run(...keys.map(key => encode(key, values[key])));
      },
      update(values: Record<string, unknown>, id: string) {
        const keys = Object.keys(values).filter(key => Object.hasOwn(columns, key) && values[key] !== undefined);
        statement(`UPDATE ${name} SET ${keys.map(key => `${column(key)}=?`).join(',')} WHERE id=?`).run(...keys.map(key => encode(key, values[key])), id);
      },
      deleteGame(gameId: string) { statement(`DELETE FROM ${name} WHERE game_id=?`).run(gameId); },
    };
  }
  return {
    set: table(schema.catalogSet), item: table(schema.catalogItem), setKey: table(schema.catalogSetKey), itemKey: table(schema.catalogSourceKey),
    priceKey: table(schema.catalogPriceKey), setImport: table(schema.catalogSetImport), alias: table(schema.catalogAlias), setAlias: table(schema.catalogSetAlias),
    mapping: table(schema.catalogPackageKey), revocation: table(schema.catalogPackageRevocation), conflict: table(schema.catalogPackageConflict),
    correction: table(schema.catalogCorrection),
  };
}

// ID adoption cascades through these foreign keys. The exclusive builder creates
// supporting indexes within its transaction and removes them before commit;
// otherwise each adopted ID scans all previously accumulated aliases.
export function withBuilderReferenceIndexes<T>(db: Db, fn: () => T): T {
  const references = [
    ['catalog_item', 'set_id'], ['catalog_alias', 'new_id'],
    ['catalog_set_alias', 'new_id'], ['catalog_candidate', 'item_id'],
  ];
  for (const [table, column] of references) db.$client.exec(`CREATE INDEX "builder_${table}_${column}" ON "${table}" ("${column}")`);
  try { return fn(); }
  finally { for (const [table, column] of references) db.$client.exec(`DROP INDEX "builder_${table}_${column}"`); }
}
