import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { catalogDb } from '../../../tests/helpers/catalog';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { acquireInstanceLock } from '../../../src/core/db/lock';
import type { Db } from '../../../src/core/db/client';
import { user } from '../../../src/core/db/schema/auth';
import { catalogGame, catalogItem, catalogSet, catalogSourceKey } from '../../../src/core/db/schema/catalog';
import { accountState, collectionEntry, importPending, ownProduct } from '../../../src/core/db/schema/collection';
import { runImportCli } from './cli';
import type { IdMap } from './id-map';

// Befehl `import:pkmn-studio` (Plan U3) gegen einen Test-Datenordner; Export, IDs und Namen sind erfunden.
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());
const ids: IdMap = { cards: new Map([['zz1-1', 900001], ['zz1-2', 900002]]), products: new Map() };
const exportDoc = { kopf: { format: 'pkmn.studio-datenexport/1', abgeschnitten: false }, daten: {
  portfolios: [{ id: 1, name: 'Erfundener Ordner' }],
  cards: [
    { id: 1, name: 'Erfundene Karte', set_name: 'Erfundenes Set', set_number: '1/9', tcg_card_id: 'zz1-1', condition: 'NM', variant: 'holo', language: 'DE', purchase_price: 2, purchase_date: '2025-01-01', source_product_id: null, status: 'active', notes: null, game: 'pokemon', quantity: 2, edition: null, portfolio_id: 1 },
    { id: 2, name: 'Verlorene Karte', set_name: 'Erfundenes Set', set_number: '2/9', tcg_card_id: 'zz1-2', condition: 'NM', variant: 'normal', language: 'DE', purchase_price: null, purchase_date: null, source_product_id: null, status: 'active', notes: null, game: 'pokemon', quantity: 1, edition: null, portfolio_id: 1 },
  ],
  products: [{ id: 3, name: 'Erfundene Box', type: 'ETB', purchase_price: 40, purchase_date: '2025-02-02', quantity: 1, catalog_product_id: null, shipping_cost: null, condition: 'sealed', status: 'active', language: 'DE', notes: null, game: 'pokemon', portfolio_id: 1 }],
} };
async function setup() {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  const dir = tmp(); const db = await catalogDb(dir, cleanup); const now = new Date('2026-09-01T12:00:00Z');
  db.insert(user).values([{ id: 'u1', email: 'ziel@example.test', name: 'Synthetic', role: 'user', country: 'DE', createdAt: now, updatedAt: now },
    { id: 'u2', email: 'andere@example.test', name: 'Synthetic', role: 'user', country: 'DE', createdAt: now, updatedAt: now }]).run();
  db.insert(catalogGame).values({ id: 'pokemon', kind: 'full', enabled: true, updatedAt: 'now' }).run();
  db.insert(catalogSet).values({ id: 'pk-set', gameId: 'pokemon', code: 'zz1', slug: 'pokemon/zz1', nameEn: 'Synthetic set', fieldOrigin: {}, createdAt: 'now', updatedAt: 'now' } as typeof catalogSet.$inferInsert).run();
  db.insert(catalogItem).values({ id: 'pk-card', gameId: 'pokemon', kind: 'card', setId: 'pk-set', number: '1', numberKey: '1', slug: 'pokemon/zz1/1', nameEn: 'Synthetic card',
    nameSearch: 'synthetic card', variants: ['normal', 'holo'], languages: null, fieldOrigin: {}, createdAt: 'now', updatedAt: 'now' } as typeof catalogItem.$inferInsert).run();
  db.insert(catalogSourceKey).values({ itemId: 'pk-card', source: 'cardmarket', externalId: '900001' }).run();
  const file = join(dir, 'daten.json'); writeFileSync(file, JSON.stringify(exportDoc));
  const env = { DATA_DIR: dir, PACKBINDER_TEST_MODULES: '1' };
  const run = (...args: string[]) => runImportCli(['--from', file, '--to', 'ziel@example.test', ...args], env, { idMap: ids });
  return { dir, db, file, env, run };
}
const counts = (db: Db) => ({ entries: db.select().from(collectionEntry).all().length, products: db.select().from(ownProduct).all().length, markers: db.select().from(accountState).all().length });

test('imports into the empty target account, reports only counts and keeps the rest in the pending list of the account', async () => {
  const { db, run } = await setup();
  const result = await run();
  expect(result.code).toBe(0);
  expect(result.output).toMatchObject({ status: 'imported', summary: { source: { rows: 3, pieces: 4 }, imported: { entries: 2, pieces: 3, ownProducts: 1, folders: 1 }, pending: { 'unmatched-not-found': { rows: 1, pieces: 1 } } } });
  const text = JSON.stringify(result.output);
  for (const name of ['Erfundene Karte', 'Verlorene Karte', 'Erfundene Box', 'Erfundener Ordner', 'Erfundenes Set', 'ziel@example.test']) expect(text).not.toContain(name);
  expect(db.select().from(collectionEntry).where(eq(collectionEntry.userId, 'u1')).all()).toHaveLength(2);
  expect(db.select().from(ownProduct).where(eq(ownProduct.userId, 'u1')).get()!.reviewHeldAt).not.toBeNull();
  expect(db.select().from(collectionEntry).where(eq(collectionEntry.userId, 'u2')).all()).toEqual([]);
  // Namen nur in der Liste „Zu klären“ im Konto (Nachtrag Abgleich §2), nie in der Ausgabe.
  expect(db.select().from(importPending).all().map(p => [p.userId, p.reason, p.name, p.setName, p.number, p.quantity])).toEqual([['u1', 'unmatched-not-found', 'Verlorene Karte', 'Erfundenes Set', '2/9', 1]]);
  // Zweiter Lauf: nichts ändert sich.
  const before = counts(db);
  expect(await run()).toMatchObject({ code: 0, output: { status: 'already-imported' } });
  expect(counts(db)).toEqual(before);
});

test('the dry run reports the target state and writes nothing', async () => {
  const { db, run } = await setup();
  expect(await run('--dry-run')).toMatchObject({ code: 0, output: { status: 'dry-run', target: { marker: 'none', blocking: [], kept: [] }, summary: { imported: { entries: 2 } } } });
  expect(counts(db)).toEqual({ entries: 0, products: 0, markers: 0 });
});

test('a capped table the importer does not read (price_history) is counted; dry run and import proceed', async () => {
  const { db, file, run } = await setup();
  const head = (cards: boolean) => ({ format: 'pkmn.studio-datenexport/1', abgeschnitten: true, tabellen: {
    portfolios: { zeilen: 1, abgeschnitten: false }, cards: { zeilen: 2, abgeschnitten: cards }, products: { zeilen: 1, abgeschnitten: false },
    price_history: { zeilen: 50000, abgeschnitten: true } } });
  writeFileSync(file, JSON.stringify({ ...exportDoc, kopf: head(false), daten: { ...exportDoc.daten, price_history: [{ id: 1 }] } }));
  expect(await run('--dry-run')).toMatchObject({ code: 0, output: { status: 'dry-run', summary: { truncatedUnreadTables: 1, imported: { entries: 2 } } } });
  expect(await run()).toMatchObject({ code: 0, output: { status: 'imported', summary: { truncatedUnreadTables: 1, imported: { entries: 2 } } } });
  expect(counts(db)).toMatchObject({ entries: 2, markers: 1 });
  writeFileSync(file, JSON.stringify({ ...exportDoc, kopf: head(true) }));
  expect(await run('--dry-run')).toMatchObject({ code: 1, output: { status: 'invalid-export' } });
});

test('a running app (instance lock held) aborts without writing', async () => {
  const { db, dir, run } = await setup();
  const lock = await acquireInstanceLock(dir); cleanup(() => lock.release());
  expect(await run()).toMatchObject({ code: 2, output: { status: 'app-running' } });
  expect(counts(db)).toEqual({ entries: 0, products: 0, markers: 0 });
});

test('a target account with stock, an unknown account or a missing database abort without writing', async () => {
  const { db, run, env, file } = await setup();
  db.insert(collectionEntry).values({ id: 'e1', userId: 'u1', itemId: 'pk-card', quantity: 1, language: 'de', variant: 'normal', condition: 'NM', createdAt: 'now', updatedAt: 'now' }).run();
  expect(await run()).toMatchObject({ code: 1, output: { status: 'not-empty', target: { blocking: ['collection_entry'] } } });
  expect(counts(db)).toEqual({ entries: 1, products: 0, markers: 0 });
  expect(await runImportCli(['--from', file, '--to', 'fehlt@example.test'], env, { idMap: ids })).toMatchObject({ code: 1, output: { status: 'unknown-account' } });
  const empty = tmp();
  expect(await runImportCli(['--from', file, '--to', 'ziel@example.test'], { ...env, DATA_DIR: empty }, { idMap: ids })).toMatchObject({ code: 1, output: { status: 'no-database' } });
  expect(existsSync(join(empty, 'packbinder.sqlite'))).toBe(false);
});

test('missing arguments are rejected', async () => {
  const { env } = await setup();
  expect(await runImportCli(['--to', 'ziel@example.test'], env, { idMap: ids })).toMatchObject({ code: 1, output: { status: 'usage' } });
});

test('there is no loss file any more: --losses is a usage error and writes nothing (Nachtrag Abgleich §2)', async () => {
  const { db, dir, run } = await setup();
  const file = join(dir, 'verluste.csv');
  expect(await run('--losses', file)).toMatchObject({ code: 1, output: { status: 'usage' } });
  expect(existsSync(file)).toBe(false);
  expect(counts(db)).toEqual({ entries: 0, products: 0, markers: 0 });
});

test('openings, sales and holo rares (Spec Öffnen §4): tree in the database, cost distributed, pieces before = active + opened + sold + pending', async () => {
  const { db, file, run } = await setup();
  db.update(catalogItem).set({ variants: ['holo'] }).where(eq(catalogItem.id, 'pk-card')).run();
  const base = exportDoc.daten.cards[0];
  writeFileSync(file, JSON.stringify({ ...exportDoc, daten: { ...exportDoc.daten,
    cards: [
      { ...base, id: 11, variant: 'normal', quantity: 3, purchase_price: 0, source_product_id: 20, created_at: '2025-04-02T09:00:00.000Z' },
      { ...base, id: 12, variant: 'holo', quantity: 1, status: 'sold', sold_price: 4, sold_date: '2025-06-01', sold_platform: 'Erfundene Börse' },
      { ...base, id: 13, tcg_card_id: 'zz1-2', quantity: 2 },
    ],
    products: [{ ...exportDoc.daten.products[0], id: 20, name: 'Erfundenes Display', type: 'Display', purchase_price: 90, status: 'opened', condition: 'opened' }] } }));
  const result = await run();
  expect(result).toMatchObject({ code: 0, output: { status: 'imported', openings: { count: 1, unknownCost: 0 },
    summary: { source: { pieces: 7 }, imported: { status: { active: 3, opened: 1, sold: 1 } }, pending: { 'unmatched-not-found': { pieces: 2 } } } } });
  const rows = db.select().from(collectionEntry).where(eq(collectionEntry.userId, 'u1')).all();
  const opening = rows.find(r => r.status === 'opened')!;
  expect(opening).toMatchObject({ statusAt: '2025-04-02', purchaseMinor: 9000, condition: 'sealed' });
  expect(rows.filter(r => r.openedFromEntryId === opening.id).map(r => [r.variant, r.quantity, r.purchaseMinor, r.note])).toEqual([['holo', 3, 3000, 'Variante normal → holo (PKMN Studio)']]);
  expect(rows.find(r => r.status === 'sold')).toMatchObject({ statusAt: '2025-06-01', note: 'verkauft für 4,00 € über Erfundene Börse (PKMN Studio)' });
  expect(JSON.stringify(result.output)).not.toContain('Erfundene');
});

test('--replace-import replaces an unchanged import and aborts on any change, with counts only (Plan Öffnen B2)', async () => {
  const { db, run } = await setup();
  expect(await run('--replace-import')).toMatchObject({ code: 1, output: { status: 'not-replaceable', replace: { reason: 'no-import' } } });
  expect((await run()).code).toBe(0);
  const before = db.select().from(collectionEntry).all();
  expect(await run('--replace-import', '--dry-run')).toMatchObject({ code: 0, output: { status: 'dry-run', replace: { mode: 'manifest', removed: { entries: 2, folders: 1, ownProducts: 1 } } } });
  expect(db.select().from(collectionEntry).all()).toEqual(before);
  expect(await run('--replace-import')).toMatchObject({ code: 0, output: { status: 'replaced', replace: { mode: 'manifest', removed: { entries: 2, folders: 1, ownProducts: 1 } }, summary: { imported: { entries: 2 } } } });
  expect(db.select().from(collectionEntry).all().map(e => e.id).some(id => before.some(b => b.id === id))).toBe(false);
  db.update(collectionEntry).set({ note: 'Von Hand', updatedAt: 'später' }).where(eq(collectionEntry.userId, 'u1')).run();
  const changed = db.select().from(collectionEntry).all();
  expect(await run('--replace-import')).toMatchObject({ code: 1, output: { status: 'changed', replace: { deviations: { changed: 2, missing: 0, added: 0 } } } });
  expect(db.select().from(collectionEntry).all()).toEqual(changed);
});

test('--legacy-unchanged needs --replace-import and --expect <Posten>/<Ordner>/<eigene Produkte>; checks the counts of the old import', async () => {
  const { db, run } = await setup();
  for (const args of [['--legacy-unchanged', '--expect', '2/1/1'], ['--replace-import', '--legacy-unchanged'], ['--replace-import', '--legacy-unchanged', '--expect', '2-1-1'],
    ['--replace-import', '--expect', '2/1/1']]) expect(await run(...args), args.join(' ')).toMatchObject({ code: 1, output: { status: 'usage' } });
  expect((await run()).code).toBe(0);
  db.update(accountState).set({ importManifest: null }).run();
  expect(await run('--replace-import')).toMatchObject({ code: 1, output: { status: 'not-replaceable', replace: { reason: 'no-manifest' } } });
  // Der einmalige Weg kennt die Liste „Zu klären“ nicht (Importe ohne Manifest hatten keine); ihre Zeilen zählen als weitere Nutzerdaten.
  expect(await run('--replace-import', '--legacy-unchanged', '--expect', '2/1/1', '--dry-run')).toMatchObject({ code: 1, output: { status: 'changed', replace: { deviations: { otherTables: 1 } } } });
  db.delete(importPending).run();
  expect(await run('--replace-import', '--legacy-unchanged', '--expect', '2850/1/11', '--dry-run')).toMatchObject({ code: 1, output: { status: 'changed',
    replace: { mode: 'legacy', found: { entries: 2, folders: 1, ownProducts: 1 }, deviations: { entries: 2848, folders: 0, ownProducts: 10 } } } });
  expect(await run('--replace-import', '--legacy-unchanged', '--expect', '2/1/1')).toMatchObject({ code: 0, output: { status: 'replaced', replace: { mode: 'legacy' } } });
  expect(db.select().from(accountState).get()!.importManifest).not.toBeNull();
});
