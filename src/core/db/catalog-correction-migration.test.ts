import { copyFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, test } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { tableSnapshot } from '../../../tests/helpers/migration';
import { openDatabase, closeDatabase } from './client';
import { runMigrations } from './migrate';
const tmp = useTmpDir(); const cleanup = useCleanup();
test('0032 adds catalog corrections and proposals while preserving every existing row', async () => {
  const dir = tmp(); copyFileSync('tests/fixtures/db/after-0031.sqlite', join(dir, 'packbinder.sqlite'));
  const db = await openDatabase(dir); cleanup(() => closeDatabase(db));
  const before = tableSnapshot(db);
  expect((await runMigrations(db, { migrationsDir: resolve('drizzle') })).applied).toEqual(['0032_catalog_correction', '0033_pending_variant_hint', '0034_monthly_report', '0035_idea_topics']);
  for (const { name, columns, rows } of before)
    expect(db.$client.prepare(`SELECT ${columns.map(c => `"${c}"`).join(',')} FROM "${name}" ${name === '__drizzle_migrations' ? `LIMIT ${rows.length}` : ''}`).all()).toEqual(rows);
  expect(db.$client.prepare('SELECT * FROM catalog_correction').all()).toEqual([]);
  expect(db.$client.prepare('SELECT * FROM catalog_correction_proposal').all()).toEqual([]);
  const item = db.$client.prepare('SELECT id FROM catalog_item LIMIT 1').get() as { id: string };
  const user = db.$client.prepare('SELECT id FROM user LIMIT 1').get() as { id: string };
  // Ein Feld je Objekt höchstens einmal korrigiert; ein Vorschlag je Konto, Objekt und Feld.
  db.$client.prepare("INSERT INTO catalog_correction (item_id, field, value, source_value, source_origin, accepted_at) VALUES (?, 'nameEn', 'B', 'A', 'demo', 'now')").run(item.id);
  expect(() => db.$client.prepare("INSERT INTO catalog_correction (item_id, field, value, accepted_at) VALUES (?, 'nameEn', 'C', 'now')").run(item.id)).toThrow(/UNIQUE/);
  db.$client.prepare("INSERT INTO catalog_correction_proposal (id, user_id, item_id, field, value, created_at) VALUES ('p1', ?, ?, 'number', '2', 'now')").run(user.id, item.id);
  expect(() => db.$client.prepare("INSERT INTO catalog_correction_proposal (id, user_id, item_id, field, value, created_at) VALUES ('p2', ?, ?, 'number', '3', 'now')").run(user.id, item.id)).toThrow(/UNIQUE/);
  expect(() => db.$client.prepare("INSERT INTO catalog_correction_proposal (id, user_id, item_id, field, value, created_at) VALUES ('p3', 'missing', ?, 'rarity', 'x', 'now')").run(item.id)).toThrow(/FOREIGN KEY/);
  // Die Korrektur folgt einer neuen Objekt-ID (Paket-Übernahme), der Vorschlag ebenso.
  db.$client.prepare('UPDATE catalog_item SET id = ? WHERE id = ?').run(`${item.id}-moved`, item.id);
  expect(db.$client.prepare('SELECT item_id FROM catalog_correction').get()).toEqual({ item_id: `${item.id}-moved` });
  expect(db.$client.prepare('SELECT item_id FROM catalog_correction_proposal').get()).toEqual({ item_id: `${item.id}-moved` });
  expect(db.$client.pragma('foreign_key_check')).toEqual([]);
});
