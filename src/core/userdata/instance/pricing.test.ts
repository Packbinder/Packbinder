import { expect, test } from 'vitest';
import { catalogDb } from '../../../../tests/helpers/catalog';
import { useCleanup, useTmpDir } from '../../../../tests/helpers/tmp';
import { ambiguousKeysOf, ambiguousKeysOfItems } from './pricing';

const tmp = useTmpDir(); const cleanup = useCleanup();
const plan = (db: Awaited<ReturnType<typeof catalogDb>>, sql: string, args: string[]) =>
  (db.$client.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...args) as { detail: string }[]).map(r => r.detail);

// Ausfall 24.11.2026: Mit vielen Schlüsseln einer Quelle nahm SQLite für `k` den Index über die Quelle und las je Objekt alle
// Schlüssel dieser Quelle. Die Prüfung je Objekt muss über den Primärschlüssel (item_id zuerst) laufen, ohne Statistik (`sqlite_stat1`) wie im Betrieb.
test('the ambiguity check per item reads the item by primary key, not every key of the source', async () => {
  const db = await catalogDb(tmp(), cleanup);
  const insert = db.$client.prepare('INSERT INTO catalog_price_key (item_id, variant, source, external_id, field) VALUES (?, ?, ?, ?, ?)');
  db.$client.exec('PRAGMA foreign_keys = OFF; BEGIN');
  for (let i = 0; i < 20_000; i++) insert.run(`item-${i % 5000}`, `v${Math.floor(i / 5000)}`, 'cardmarket', String(i), 'trend');
  db.$client.exec('COMMIT; PRAGMA foreign_keys = ON');
  // Die SQL der beiden Funktionen mitschneiden und ihren Plan prüfen.
  const seen: string[] = []; const prepare = db.$client.prepare.bind(db.$client);
  db.$client.prepare = ((sql: string) => { seen.push(sql); return prepare(sql); }) as typeof db.$client.prepare;
  ambiguousKeysOf(db, 'item-1', 'cardmarket'); ambiguousKeysOfItems(db, ['item-1', 'item-2'], 'cardmarket');
  db.$client.prepare = prepare as typeof db.$client.prepare;
  expect(seen).toHaveLength(2);
  for (const detail of [...plan(db, seen[0], ['item-1', 'cardmarket']), ...plan(db, seen[1], ['cardmarket', 'item-1', 'item-2'])].filter(d => / k /.test(` ${d} `) || d.startsWith('SEARCH k') || d.startsWith('SCAN k')))
    expect(detail).toMatch(/^SEARCH k USING INDEX sqlite_autoindex_catalog_price_key_1 \(item_id=\?/);
});
