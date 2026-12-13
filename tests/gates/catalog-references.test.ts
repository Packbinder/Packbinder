import type Database from 'better-sqlite3';
import { expect, test } from 'vitest';
import { catalogDb } from '../helpers/catalog';
import { useCleanup, useTmpDir } from '../helpers/tmp';
const tmp=useTmpDir(); const cleanup=useCleanup();
function violations(c: Database.Database): string[] {
  const tables=c.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as {name:string}[];
  return tables.flatMap(({name}) => (c.pragma(`foreign_key_list("${name.replaceAll('"','""')}")`) as {table:string;to:string|null;on_update:string}[])
    .filter(f => ['catalog_item','catalog_set'].includes(f.table) && (f.to === 'id' || f.to === null) && f.on_update !== 'CASCADE').map(f=>`${name} → ${f.table}: ${f.on_update}`));
}
test('every reference to catalog IDs cascades on update, including future tables',async()=>{
  const db=await catalogDb(tmp(),cleanup); expect(violations(db.$client)).toEqual([]);
});
test('gate detects a future table without ON UPDATE CASCADE',async()=>{
  const db=await catalogDb(tmp(),cleanup); db.$client.exec('CREATE TABLE probe(id text REFERENCES catalog_item(id))');
  expect(violations(db.$client)).toContain('probe → catalog_item: NO ACTION');
});
test('gate detects an implicit reference to the catalog primary key without a cascade',async()=>{
  const db=await catalogDb(tmp(),cleanup); db.$client.exec('CREATE TABLE implicit_probe(id text REFERENCES catalog_item)');
  expect(violations(db.$client)).toContain('implicit_probe → catalog_item: NO ACTION');
});
