import { afterEach, expect, test, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { collectionDb } from '../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import type { Db } from '../db/client';
import { catalogAlias, catalogItem } from '../db/schema/catalog';
import { accountState, collectionEntry, collectionFolder, entryPhoto, importPending, ownProduct } from '../db/schema/collection';
import { collectionSnapshot } from '../db/schema/pricing';
import { userTheme } from '../db/schema/themes';
import { addEntry, deleteEntry, updateEntry } from '../collection/commands';
import { assignPending, discardPending } from '../collection/pending';
import { importPlan } from './import';
import type { ImportPlan } from './import-plan';

// `--replace-import` (Plan Öffnen B2): ersetzt nur einen Bestand, der genau dem Manifest des letzten Imports entspricht, bzw. beim
// einmaligen Weg ohne Manifest den gezählten, nie geänderten Bestand. Prüfung, Löschen und Neuimport in einer Transaktion.
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
const FIRST = 'synthetic-import:first'; const SECOND = 'synthetic-import:second';
function planFor(itemId: string, note = 'Synthetic note'): ImportPlan {
  return {
    folders: [{ ref: '1', name: 'Hauptordner' }],
    ownProducts: [{ ref: 'p1', gameId: 'demo-game', kind: 'sealed', name: 'Synthetic imported box', category: 'booster', languages: ['en'], variants: [] }],
    entries: [
      { itemId, ownProductRef: null, quantity: 2, language: 'en', variant: 'plain', condition: 'NM', purchaseMinor: 150, purchaseCurrency: 'EUR', purchaseDate: '2025-03-04', folderRef: '1', note },
      { itemId, ownProductRef: null, quantity: 1, language: 'en', variant: 'plain', condition: 'EX', purchaseMinor: 99, purchaseCurrency: 'EUR', purchaseDate: null, folderRef: null, note: '' },
      { itemId: null, ownProductRef: 'p1', quantity: 1, language: 'en', variant: null, condition: 'sealed', purchaseMinor: 9999, purchaseCurrency: 'EUR', purchaseDate: null, folderRef: null, note: '' },
    ],
  };
}
const rows = (db: Db) => ['collection_entry', 'collection_folder', 'own_product', 'account_state', 'collection_snapshot', 'user_theme']
  .map(table => db.$client.prepare(`SELECT * FROM "${table}" ORDER BY rowid`).all());
const of = (db: Db, userId: string) => ({ entries: db.select().from(collectionEntry).where(eq(collectionEntry.userId, userId)).all(),
  folders: db.select().from(collectionFolder).where(eq(collectionFolder.userId, userId)).all(), products: db.select().from(ownProduct).where(eq(ownProduct.userId, userId)).all() });
async function imported() {
  const d = await collectionDb(tmp(), cleanup);
  expect((await importPlan(d.c, planFor(d.item.id), { marker: FIRST })).status).toBe('imported');
  await addEntry(d.b, d.input);
  return d;
}
// Wie `applyCatalogAlias`: neues Objekt, Alias alt → neu, Posten umgehängt ohne `updated_at` (Befund Gegenlesen #60).
function aliasAfterImport(d: Awaited<ReturnType<typeof imported>>, createdAt = '2999-01-01T00:00:00.000Z') {
  d.db.insert(catalogItem).values({ ...d.item, id: 'item-new', number: 'new', numberKey: 'new', slug: 'synthetic-new', nameEn: 'Synthetic new', nameSearch: 'synthetic new' }).run();
  d.db.insert(catalogAlias).values({ oldId: d.item.id, newId: 'item-new', reason: 'synthetic', createdAt }).run();
  d.db.update(collectionEntry).set({ itemId: 'item-new' }).where(eq(collectionEntry.itemId, d.item.id)).run();
}
const replace = (d: Awaited<ReturnType<typeof imported>>, opts: { dryRun?: boolean; legacy?: { entries: number; folders: number; ownProducts: number }; marker?: string } = {}) =>
  importPlan(d.c, planFor(d.item.id, 'Neu importiert'), { marker: opts.marker ?? SECOND, dryRun: opts.dryRun, replace: { legacy: opts.legacy } });

test('every import stores a manifest of its rows (entries, folders, own products)', async () => {
  const d = await imported();
  const manifest = d.db.select().from(accountState).where(eq(accountState.userId, 'c')).get()!.importManifest!;
  const rows = of(d.db, 'c');
  expect(Object.keys(manifest.rows.collection_entry!).sort()).toEqual(rows.entries.map(e => e.id).sort());
  expect(Object.keys(manifest.rows.collection_folder!)).toEqual(rows.folders.map(f => f.id));
  expect(Object.keys(manifest.rows.own_product!)).toEqual(rows.products.map(p => p.id));
});

test('an unchanged account is replaced in one go; themes, snapshots and other accounts stay', async () => {
  const d = await imported();
  d.db.insert(userTheme).values({ id: 'theme-c', userId: 'c', kind: 'file', data: '{}', createdAt: 'now', updatedAt: 'now' }).run();
  d.db.insert(collectionSnapshot).values({ userId: 'c', day: '2026-10-22', gameId: 'demo-game', kind: 'sealed', purchaseFallbackMinor: 1, costMinor: 1, pieces: 1, piecesWithoutValue: 0, sources: {}, priceDay: null, recordedAt: '2026-10-22T12:00:00Z', origin: 'job', timezone: 'Europe/Berlin', hint: [] }).run();
  const old = of(d.db, 'c'); const other = of(d.db, 'b');
  const before = rows(d.db);
  expect(await replace(d, { dryRun: true })).toMatchObject({ status: 'dry-run', replace: { mode: 'manifest', deviations: { missing: 0, added: 0, changed: 0, otherTables: 0 }, removed: { entries: 3, folders: 1, ownProducts: 1 } } });
  expect(rows(d.db)).toEqual(before);
  expect(await replace(d)).toMatchObject({ status: 'replaced', target: { marker: 'other', kept: ['collection_snapshot', 'user_theme'] }, replace: { mode: 'manifest', removed: { entries: 3, folders: 1, ownProducts: 1 } } });
  const now = of(d.db, 'c');
  expect(now.entries.map(e => e.note).sort()).toEqual(['', '', 'Neu importiert']);
  expect(now.entries.some(e => old.entries.some(o => o.id === e.id))).toBe(false);
  expect(now.folders).toHaveLength(1); expect(now.products).toHaveLength(1);
  expect(d.db.select().from(accountState).where(eq(accountState.userId, 'c')).get()).toMatchObject({ restoredExportId: SECOND });
  expect(Object.keys(d.db.select().from(accountState).where(eq(accountState.userId, 'c')).get()!.importManifest!.rows.collection_entry!).sort()).toEqual(now.entries.map(e => e.id).sort());
  expect(d.db.select().from(userTheme).where(eq(userTheme.userId, 'c')).all()).toHaveLength(1);
  expect(d.db.select().from(collectionSnapshot).where(eq(collectionSnapshot.userId, 'c')).all()).toHaveLength(1);
  expect(of(d.db, 'b')).toEqual(other);
  // Derselbe Export darf erneut ersetzen (neue Import-Regeln), der Bestand entspricht ja dem neuen Manifest.
  expect((await replace(d, { marker: SECOND })).status).toBe('replaced');
});

test('a changed, deleted or added entry, a renamed folder or a changed own product aborts without any change', async () => {
  const cases: [string, (d: Awaited<ReturnType<typeof imported>>) => Promise<unknown>, Record<string, number>][] = [
    ['changed entry', async d => updateEntry(d.c, of(d.db, 'c').entries.find(e => e.note)!.id, { note: 'Von Hand geändert' }), { changed: 1 }],
    ['deleted entry', async d => deleteEntry(d.c, of(d.db, 'c').entries[0].id), { missing: 1 }],
    ['added entry', async d => addEntry(d.c, { ...d.input, note: 'Später angelegt' }), { added: 1 }],
    ['renamed folder', async d => d.db.update(collectionFolder).set({ name: 'Umbenannt', nameKey: 'umbenannt' }).where(eq(collectionFolder.userId, 'c')).run(), { changed: 1 }],
    ['changed own product', async d => d.db.update(ownProduct).set({ name: 'Anders' }).where(eq(ownProduct.userId, 'c')).run(), { changed: 1 }],
    ['released own product', async d => d.db.update(ownProduct).set({ reviewHeldAt: null }).where(eq(ownProduct.userId, 'c')).run(), { changed: 1 }],
    ['catalog alias', async d => aliasAfterImport(d), { changed: 2 }],
    // Codeprüfung 02.11.2026 (high): ein später hochgeladenes Foto steht nicht im Export, fiele beim Ersetzen aber mit dem Posten weg.
    ['photo added later', async d => d.db.insert(entryPhoto).values({ entryId: of(d.db, 'c').entries[0].id, userId: 'c', hash: 'f'.repeat(64), bytes: 10, createdAt: 'now' }).run(), { otherTables: 1 }],
  ];
  for (const [name, change, expected] of cases) {
    const d = await imported(); await change(d);
    const before = rows(d.db);
    const deviations = { missing: 0, added: 0, changed: 0, otherTables: 0, ...expected };
    expect(await replace(d, { dryRun: true }), name).toMatchObject({ status: 'changed', replace: { mode: 'manifest', deviations } });
    expect(await replace(d), name).toMatchObject({ status: 'changed', replace: { mode: 'manifest', deviations } });
    expect(rows(d.db), name).toEqual(before);
  }
});

test('replace needs a previous import with a manifest; an error in the new plan rolls the removal back', async () => {
  const d = await collectionDb(tmp(), cleanup);
  expect(await importPlan(d.c, planFor(d.item.id), { marker: SECOND, replace: {} })).toMatchObject({ status: 'not-replaceable', replace: { reason: 'no-import' } });
  await importPlan(d.c, planFor(d.item.id), { marker: FIRST });
  d.db.update(accountState).set({ importManifest: null }).where(eq(accountState.userId, 'c')).run();
  const before = rows(d.db);
  expect(await importPlan(d.c, planFor(d.item.id), { marker: SECOND, replace: {} })).toMatchObject({ status: 'not-replaceable', replace: { mode: 'manifest', reason: 'no-manifest' } });
  expect(rows(d.db)).toEqual(before);
  const e = await imported();
  const after = rows(e.db);
  const broken = planFor(e.item.id); broken.entries[0].variant = 'not-a-variant';
  await expect(importPlan(e.c, broken, { marker: SECOND, replace: {} })).rejects.toMatchObject({ body: { code: 'INVALID_VARIANT' } });
  expect(rows(e.db)).toEqual(after);
});

test('legacy path without manifest: matching counts and untouched rows replace; any deviation aborts without change', async () => {
  const legacy = async () => { const d = await imported(); d.db.update(accountState).set({ importManifest: null }).where(eq(accountState.userId, 'c')).run(); return d; };
  const counts = { entries: 3, folders: 1, ownProducts: 1 };
  const ok = await legacy();
  expect(await replace(ok, { legacy: counts, dryRun: true })).toMatchObject({ status: 'dry-run', replace: { mode: 'legacy', found: counts,
    deviations: { entries: 0, folders: 0, ownProducts: 0, updated: 0, createdLater: 0, released: 0, aliased: 0, otherTables: 0 }, removed: counts } });
  expect(await replace(ok, { legacy: counts })).toMatchObject({ status: 'replaced', replace: { mode: 'legacy', removed: counts } });
  expect(ok.db.select().from(accountState).where(eq(accountState.userId, 'c')).get()!.importManifest).not.toBeNull();
  // Mit Manifest ist der einmalige Weg gesperrt.
  expect(await replace(ok, { legacy: counts })).toMatchObject({ status: 'not-replaceable', replace: { mode: 'legacy', reason: 'has-manifest' } });

  const cases: [string, (d: Awaited<ReturnType<typeof legacy>>) => Promise<unknown>, typeof counts, Record<string, number>][] = [
    ['other counts', async () => null, { entries: 2850, folders: 1, ownProducts: 11 }, { entries: 2847, ownProducts: 10 }],
    ['updated entry', async d => updateEntry(d.c, of(d.db, 'c').entries[0].id, { note: 'Von Hand geändert' }), counts, { updated: 1 }],
    // Gleiche Zahlen, aber ein Posten gelöscht und einer später angelegt.
    ['created later', async d => { await deleteEntry(d.c, of(d.db, 'c').entries[0].id); return addEntry(d.c, { ...d.input, note: 'Später angelegt' }); }, counts, { createdLater: 1 }],
    ['released own product', async d => d.db.update(ownProduct).set({ reviewHeldAt: null }).where(eq(ownProduct.userId, 'c')).run(), counts, { released: 1 }],
    // Alias nach dem Import hängt Posten um, ohne `updated_at` zu ändern; konservativ zählt jeder Posten auf ein solches Ziel.
    ['catalog alias after import', async d => aliasAfterImport(d), counts, { aliased: 2 }],
    // Ein Posten auf einer Alias-Quelle (noch nicht umgehängt) weicht vom heutigen Ziel ab.
    ['entry on an alias source', async d => {
      d.db.insert(catalogItem).values({ ...d.item, id: 'item-new', number: 'new', numberKey: 'new', slug: 'synthetic-new', nameEn: 'Synthetic new', nameSearch: 'synthetic new' }).run();
      d.db.insert(catalogAlias).values({ oldId: d.item.id, newId: 'item-new', reason: 'synthetic', createdAt: '2000-01-01T00:00:00.000Z' }).run();
    }, counts, { aliased: 2 }],
  ];
  for (const [name, change, expect_, expected] of cases) {
    const d = await legacy(); await change(d);
    const before = rows(d.db);
    expect(await replace(d, { legacy: expect_ }), name).toMatchObject({ status: 'changed', replace: { mode: 'legacy',
      deviations: { entries: 0, folders: 0, ownProducts: 0, updated: 0, createdLater: 0, released: 0, aliased: 0, otherTables: 0, ...expected } } });
    expect(rows(d.db), name).toEqual(before);
  }
  // Ein Alias von vor dem Import blockiert nicht: Der damalige Import hat schon auf das Ziel aufgelöst.
  const older = await legacy(); aliasAfterImport(older, '2000-01-01T00:00:00.000Z');
  expect(await replace(older, { legacy: counts })).toMatchObject({ status: 'replaced', replace: { deviations: { aliased: 0 } } });
});

// Nachtrag Abgleich §2/§4: die Liste „Zu klären“ gehört zum Import und zum Manifest. Ersetzen ersetzt auch die Liste, scheitert nach
// Zuordnen oder Verwerfen einer Zeile und rollt bei einem Fehler vollständig zurück; ein älteres Manifest ohne Liste gilt als „Liste leer“.
const pending = (name: string, over: Partial<NonNullable<ImportPlan['pending']>[number]> = {}): NonNullable<ImportPlan['pending']>[number] => ({
  reason: 'unmatched-not-found', kind: 'card', gameId: 'demo-game', name, setName: 'Synthetic set', number: '7', category: null, variant: 'plain', language: 'en',
  condition: 'NM', quantity: 1, purchaseMinor: null, purchaseCurrency: 'EUR', purchaseDate: null, folderRef: '1', note: '', ...over });
const withPending = (itemId: string, names: string[], note?: string): ImportPlan => ({ ...planFor(itemId, note), pending: names.map(n => pending(n)) });
const listOf = (db: Db) => db.select().from(importPending).where(eq(importPending.userId, 'c')).all();
const all = (db: Db) => [...rows(db), db.$client.prepare('SELECT * FROM import_pending ORDER BY rowid').all()];

test('the pending list is part of the import and its manifest; replace replaces it', async () => {
  const d = await collectionDb(tmp(), cleanup);
  expect((await importPlan(d.c, withPending(d.item.id, ['Synthetic open 1', 'Synthetic open 2']), { marker: FIRST })).status).toBe('imported');
  const first = listOf(d.db);
  expect(first.map(p => p.name)).toEqual(['Synthetic open 1', 'Synthetic open 2']);
  expect(first[0].folderId).toBe(of(d.db, 'c').folders[0].id);
  expect(Object.keys(d.db.select().from(accountState).where(eq(accountState.userId, 'c')).get()!.importManifest!.rows.import_pending!).sort()).toEqual(first.map(p => p.id).sort());
  const result = await importPlan(d.c, withPending(d.item.id, ['Synthetic open 3'], 'Neu importiert'), { marker: SECOND, replace: {} });
  expect(result).toMatchObject({ status: 'replaced', replace: { deviations: { missing: 0, added: 0, changed: 0, otherTables: 0 } } });
  expect(listOf(d.db).map(p => p.name)).toEqual(['Synthetic open 3']);
});

test('replace fails after a row was assigned or discarded, and rolls back completely on an error', async () => {
  for (const [name, change, expected] of [
    ['discarded', async (d: Awaited<ReturnType<typeof collectionDb>>) => discardPending(d.c, listOf(d.db)[0].id), { missing: 1 }],
    ['assigned', async (d: Awaited<ReturnType<typeof collectionDb>>) => assignPending(d.c, listOf(d.db)[0].id, { itemId: d.item.id }), { missing: 1, added: 1 }],
  ] as const) {
    const d = await collectionDb(tmp(), cleanup);
    await importPlan(d.c, withPending(d.item.id, ['Synthetic open 1']), { marker: FIRST });
    await change(d);
    const before = all(d.db);
    expect(await importPlan(d.c, withPending(d.item.id, ['Synthetic open 1']), { marker: SECOND, replace: {} }), name).toMatchObject({ status: 'changed', replace: { deviations: expected } });
    expect(all(d.db), name).toEqual(before);
  }
  const d = await collectionDb(tmp(), cleanup);
  await importPlan(d.c, withPending(d.item.id, ['Synthetic open 1']), { marker: FIRST });
  const before = all(d.db);
  const broken = withPending(d.item.id, ['Synthetic open 2']); broken.pending![0].folderRef = 'missing-folder';
  await expect(importPlan(d.c, broken, { marker: SECOND, replace: {} })).rejects.toMatchObject({ body: { code: 'NOT_FOUND' } });
  expect(all(d.db)).toEqual(before);
});

test('an older manifest without the list counts as an empty list', async () => {
  const d = await collectionDb(tmp(), cleanup);
  await importPlan(d.c, planFor(d.item.id), { marker: FIRST });
  const state = d.db.select().from(accountState).where(eq(accountState.userId, 'c')).get()!;
  const { import_pending: _list, ...older } = state.importManifest!.rows; void _list;
  d.db.update(accountState).set({ importManifest: { version: 1, rows: older } }).where(eq(accountState.userId, 'c')).run();
  expect(await importPlan(d.c, withPending(d.item.id, ['Synthetic open 1']), { marker: SECOND, replace: {} })).toMatchObject({ status: 'replaced' });
  expect(listOf(d.db).map(p => p.name)).toEqual(['Synthetic open 1']);
});

test('pending rows are checked: origin only on an opened plan row, an unknown object is not kept, invalid rows abort', async () => {
  const d = await collectionDb(tmp(), cleanup);
  const base = planFor(d.item.id);
  const opened = { ...base, entries: [...base.entries, { itemId: 'sealed-item', ownProductRef: null, quantity: 1, language: 'en', variant: null, condition: 'sealed', purchaseMinor: 500,
    purchaseCurrency: 'EUR', purchaseDate: null, folderRef: null, note: '', ref: 'box', status: 'opened' as const, statusAt: '2025-05-01' }],
    pending: [pending('Synthetic content', { openedFromRef: 'box', itemId: 'missing-item', status: 'sold', statusAt: '2025-06-01' })] };
  for (const [patch, code] of [[{ openedFromRef: 'missing' }, 'INVALID_EXPORT'], [{ reason: 'Not A Code' }, 'INVALID_EXPORT'], [{ quantity: -1 }, 'INVALID_EXPORT'],
    [{ purchaseDate: '2025-02-30' }, 'INVALID_DATE'], [{ purchaseCurrency: 'XXX' }, 'INVALID_CURRENCY'], [{ gameId: 'no-such-game' }, 'UNKNOWN_GAME']] as const) {
    const plan = { ...opened, pending: [{ ...opened.pending[0], ...patch }] };
    await expect(importPlan(d.c, plan, { marker: FIRST }), JSON.stringify(patch)).rejects.toMatchObject({ body: { code } });
  }
  expect(listOf(d.db)).toEqual([]);
  await importPlan(d.c, opened, { marker: FIRST });
  const box = of(d.db, 'c').entries.find(e => e.status === 'opened')!;
  expect(listOf(d.db).map(p => [p.openedFromEntryId, p.itemId, p.status, p.statusAt])).toEqual([[box.id, null, 'sold', '2025-06-01']]);
});

test.each(['manifest', 'legacy'] as const)('a passkey survives replacing an unchanged import in %s mode without blocking it', async mode => {
  const d = await imported();
  const insert = d.db.$client.prepare('INSERT INTO passkey (id, user_id, public_key, credential_id, counter, device_type, backed_up, name, created_at) VALUES (?, ?, ?, ?, 0, ?, 0, ?, ?)');
  for (const userId of ['b', 'c']) insert.run(`key-${userId}`, userId, 'synthetic-public-key', `credential-${userId}`, 'singleDevice', 'Synthetic passkey', 1_700_000_000_000);
  const keys = () => d.db.$client.prepare('SELECT * FROM passkey ORDER BY id').all();
  const before = keys();
  if (mode === 'legacy') d.db.update(accountState).set({ importManifest: null }).where(eq(accountState.userId, 'c')).run();
  const options = mode === 'legacy' ? { legacy: { entries: 3, folders: 1, ownProducts: 1 } } : {};
  expect(await replace(d, { ...options, dryRun: true })).toMatchObject({ status: 'dry-run', replace: { mode, deviations: { otherTables: 0 } } });
  expect(keys()).toEqual(before);
  expect(await replace(d, options)).toMatchObject({ status: 'replaced', replace: { mode, deviations: { otherTables: 0 } } });
  expect(keys()).toEqual(before);
  expect(of(d.db, 'c').entries.map(e => e.note).sort()).toEqual(['', '', 'Neu importiert']);
});
