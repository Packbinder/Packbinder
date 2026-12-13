import { afterEach, expect, test, vi } from 'vitest';
import { resolve } from 'node:path';
import { eq } from 'drizzle-orm';
import { collectionDb } from '../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { testAddon } from '../../../tests/fixtures/addons/test-addon';
import { initializeAddons, registerAddonForTests, setAddonEnabled } from '../addons/host';
import { createAddonApi } from '../../../tests/helpers/addons';
import { addEntry, createFolder, listEntries, deleteEntry, deleteFolder } from '../collection/commands';
import { createOwnProduct, listOwnProducts } from '../collection/products';
import { approveOwnProduct } from '../collection/confirm';
import { snapshotSeries } from '../pricing/snapshot';
import { accountState } from '../db/schema/collection';
import { collectionSnapshot, pricePoint } from '../db/schema/pricing';
import { catalogGame, catalogItem, catalogPackageState, catalogSourceKey, catalogAlias } from '../db/schema/catalog';
import { exportCollection } from './export';
import { restoreCollection } from './restore';
import { exportCsv } from './csv';
import { exportSchema } from './format';
import * as format from './format';
import { setSourceEnabled } from '../settings';
import { ENTRY_ROWS_MAX } from '../collection/repo/store';

const tmp = useTmpDir(); const cleanup = useCleanup();
async function setup() {
  const d = await collectionDb(tmp(), cleanup);
  registerAddonForTests(testAddon, resolve('tests/fixtures/addons/test-addon/drizzle')); await initializeAddons(d.db); await setAddonEnabled(d.a, 'test', true);
  return d;
}
async function populated() {
  const d = await setup(); const folder = await createFolder(d.a, 'Synthetic; "Folder"');
  await addEntry(d.a, { ...d.input, folderId: folder.id, quantity: 2, purchaseMinor: 1234, purchaseDate: '2026-01-01', note: 'line1\nline2' });
  const own = (await createOwnProduct(d.a, { gameId: 'demo-game', kind: 'sealed', name: 'Synthetic own', category: 'booster', languages: ['en'] })).ownProduct;
  await addEntry(d.a, { ownProductId: own.id, quantity: 3, language: 'en', condition: 'sealed', purchaseMinor: 0 });
  d.db.insert(collectionSnapshot).values({ userId: 'a', day: '2026-10-21', gameId: 'demo-game', kind: 'card', purchaseFallbackMinor: 123, costMinor: 2468, pieces: 2, piecesWithoutValue: 0, sources: {}, recordedAt: '2026-10-21T21:59:00Z', origin: 'job', timezone: 'Europe/Berlin', hint: [] }).run();
  await createAddonApi('test', d.a).rows('addon_test_notes').insert({ text: 'Synthetic note' });
  return d;
}

test('export → restore on second instance gives same collection and complete items, no price points', async () => {
  const source = await populated();
  source.db.insert(pricePoint).values({ source: 'demo-source', externalId: 'synthetic', field: 'trend', currency: 'EUR', day: '2026-10-21', valueMinor: 999999 }).run();
  await addEntry(source.b, { ...source.input, note: 'SECRET' });
  const doc = await exportCollection(source.a);
  expect(exportSchema.safeParse(doc).success).toBe(true); expect(JSON.stringify(doc)).not.toContain('SECRET'); expect(JSON.stringify(doc)).not.toContain('999999');
  expect(doc.items[0]).toMatchObject({ id: source.item.id, gameId: 'demo-game', kind: 'card', set: { code: source.set.code, nameEn: source.set.nameEn }, number: source.item.number, nameEn: source.item.nameEn, variants: source.item.variants, languages: source.item.languages });
  expect(doc.items[0]).toHaveProperty('keys'); expect(doc.snapshots[0]).toMatchObject({ origin: 'job', timezone: 'Europe/Berlin' });
  const target = await setup();
  await restoreCollection(target.b, JSON.stringify(doc));
  const after = await exportCollection(target.b);
  expect(after.entries.map(e => [e.quantity, e.language, e.variant, e.condition, e.purchaseMinor, e.purchaseDate, e.note])).toEqual(doc.entries.map(e => [e.quantity, e.language, e.variant, e.condition, e.purchaseMinor, e.purchaseDate, e.note]));
  expect(after.snapshots[0]).toMatchObject({ ...doc.snapshots[0], origin: 'restored' });
  expect(after.addons.test.addon_test_notes[0]).toMatchObject({ text: 'Synthetic note' });
  expect(after.addons.test.addon_test_notes[0].id).not.toBe(doc.addons.test.addon_test_notes[0].id);
  expect(after.entries.every(e => !doc.entries.some(old => old.id === e.id))).toBe(true);
  expect(after.folders[0].id).not.toBe(doc.folders[0].id);
  expect(after.ownProducts[0].id).not.toBe(doc.ownProducts[0].id);
  expect(target.db.$client.prepare('SELECT count(*) AS n FROM account_rate WHERE user_id=?').get('b')).toEqual({ n: 0 });
});
test('restore on same instance gets new ids and follows alias', async () => {
  const d = await populated();
  d.db.insert(catalogAlias).values({ oldId: 'old-item', newId: d.item.id, reason: 'Synthetic', createdAt: 'now' }).run();
  const doc = await exportCollection(d.a); const oldId = doc.items[0].id; doc.items[0].id = 'old-item'; doc.entries.find(e => e.itemId === oldId)!.itemId = 'old-item';
  await restoreCollection(d.b, JSON.stringify(doc));
  const entries = await listEntries(d.b); expect(entries.find(e => e.itemId)?.itemId).toBe(d.item.id); expect(entries.every(e => !doc.entries.some(o => o.id === e.id))).toBe(true);
});
// Spec §12 Punkt 5 in einem Lauf: zweite Instanz mit älterem Paket verlangt erst die Aktualisierung; danach dieselbe Sammlung
// mit eigenem Produkt und über den Alias der Zielinstanz aufgelöster Karte.
test('second instance: older package asks for an update first, then the same collection with own product and resolved alias', async () => {
  const source = await populated(); const doc = await exportCollection(source.a);
  doc.instance.packageVersions['demo-game'] = '20261031.2';
  const oldId = doc.items[0].id; doc.items[0].id = 'old-item'; doc.entries.find(e => e.itemId === oldId)!.itemId = 'old-item';
  const target = await setup();
  target.db.insert(catalogAlias).values({ oldId: 'old-item', newId: target.item.id, reason: 'Synthetic', createdAt: 'now' }).run();
  target.db.insert(catalogPackageState).values({ gameId: 'demo-game', format: 'catalog/v1', version: '20261031.1', status: 'complete', startedAt: 'now' }).run();
  await expect(restoreCollection(target.b, JSON.stringify(doc))).rejects.toMatchObject({ body: { code: 'PACKAGE_OLDER' } });
  expect(await listEntries(target.b)).toEqual([]);
  target.db.update(catalogPackageState).set({ version: '20261031.2' }).where(eq(catalogPackageState.gameId, 'demo-game')).run();
  await restoreCollection(target.b, JSON.stringify(doc));
  const after = await exportCollection(target.b); const shape = (e: (typeof doc.entries)[number]) => [e.quantity, e.language, e.condition, e.purchaseMinor, e.note];
  expect(after.entries.map(shape)).toEqual(doc.entries.map(shape));
  expect(after.entries.find(e => e.itemId)?.itemId).toBe(target.item.id);
  expect(after.ownProducts).toHaveLength(1); expect(after.ownProducts[0]).toMatchObject({ name: 'Synthetic own', kind: 'sealed' });
  expect(after.entries.find(e => e.ownProductId)?.ownProductId).toBe(after.ownProducts[0].id);
});
test('unknown l_ id with key owned by one target item maps to it', async () => {
  const d = await populated(); const doc = await exportCollection(d.a); const old = doc.items[0].id;
  doc.items[0].id = 'l_foreign'; doc.entries.find(e => e.itemId === old)!.itemId = 'l_foreign';
  await restoreCollection(d.b, JSON.stringify(doc));
  expect((await listEntries(d.b)).find(e => e.itemId)?.itemId).toBe(d.item.id);
});
test('unknown card with variants becomes own product, keys remain unconfirmed and complete metadata survives next export', async () => {
  const d = await populated(); const doc = await exportCollection(d.a); const item = doc.items[0]; const old = item.id;
  item.id = 'l_unknown'; item.keys = [{ source: 'demo-source', externalId: 'unseen' }, { source: 'other-source', externalId: 'unseen-too' }];
  item.set!.id = 'l_unknown_set'; item.set!.code = 'UNKNOWN'; item.set!.nameEn = 'Synthetic unknown set';
  doc.entries.find(e => e.itemId === old)!.itemId = item.id;
  await restoreCollection(d.b, JSON.stringify(doc));
  const entries = await listEntries(d.b); const restored = (await listOwnProducts(d.b)).find(p => p.kind === 'card')!;
  expect(entries.find(e => e.ownProductId === restored.id)?.variant).toBe(doc.entries.find(e => e.variant)!.variant);
  expect(restored).toMatchObject({ state: 'private', promotedItemId: null, sourceRef: { evidence: 'none' } });
  expect(d.db.select().from(catalogSourceKey).where(eq(catalogSourceKey.externalId, 'unseen')).all()).toEqual([]);
  const again = await exportCollection(d.b); expect(again.ownProducts.find(p => p.id === restored.id)?.restoredItem).toEqual(item);
});
test('ambiguous keys never choose one object', async () => {
  const d = await populated(); const doc = await exportCollection(d.a); const oldId = doc.items[0].id; doc.items[0].id = 'l_foreign'; doc.entries.find(e => e.itemId === oldId)!.itemId = 'l_foreign';
  d.db.insert(catalogItem).values({ ...d.item, id: 'second', number: '99', numberKey: '99' }).run();
  d.db.insert(catalogSourceKey).values({ itemId: 'second', source: 'demo-source', externalId: 'different' }).run();
  doc.items[0].keys.push({ source: 'demo-source', externalId: 'different' });
  await restoreCollection(d.b, JSON.stringify(doc));
  expect((await listEntries(d.b)).every(e => e.itemId === null)).toBe(true);
  expect((await listOwnProducts(d.b)).filter(p => p.kind === 'card')).toHaveLength(1);
});
test('empty export then second restore rejected; marker survives later emptying', async () => {
  const d = await setup(); const doc = await exportCollection(d.a);
  await restoreCollection(d.b, JSON.stringify(doc));
  await expect(restoreCollection(d.b, JSON.stringify(doc))).rejects.toMatchObject({ status: 'CONFLICT', body: { code: 'ALREADY_RESTORED' } });
  expect(d.db.select().from(accountState).where(eq(accountState.userId, 'b')).get()?.restoredExportId).toBe(doc.exportId);
  const full = await populated(); const fullDoc = await exportCollection(full.a); fullDoc.addons = {}; fullDoc.snapshots = []; fullDoc.ownProducts = []; fullDoc.entries = fullDoc.entries.filter(e => e.itemId);
  await restoreCollection(full.b, JSON.stringify(fullDoc));
  for (const e of await listEntries(full.b)) await deleteEntry(full.b, e.id);
  const restoredDoc = await exportCollection(full.b); for (const f of restoredDoc.folders) await deleteFolder(full.b, f.id);
  await expect(restoreCollection(full.b, JSON.stringify(fullDoc))).rejects.toMatchObject({ body: { code: 'ALREADY_RESTORED' } });
});
test('parallel restores: one wins', async () => {
  const d = await setup(); const json = JSON.stringify(await exportCollection(d.a));
  const results = await Promise.allSettled([restoreCollection(d.b, json), restoreCollection(d.b, json)]);
  expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
  expect(results.find(r => r.status === 'rejected')).toMatchObject({ reason: { body: { code: 'ALREADY_RESTORED' } } });
});
test('duplicate daily snapshots are INVALID_EXPORT and leave account and marker unchanged', async () => {
  const d = await populated(); const doc = await exportCollection(d.a);
  doc.snapshots.push({ ...doc.snapshots[0], timezone: 'UTC' });
  await expect(restoreCollection(d.b, JSON.stringify(doc))).rejects.toMatchObject({ status: 'BAD_REQUEST', body: { code: 'INVALID_EXPORT' } });
  const after = await exportCollection(d.b);
  expect(after.entries).toEqual([]); expect(after.snapshots).toEqual([]); expect(after.folders).toEqual([]);
  expect(d.db.select().from(accountState).where(eq(accountState.userId, 'b')).get()).toBeUndefined();
});
test.each(['addon', 'folder', 'own', 'snapshot', 'entry'])('non-empty incl. addon rows rejected: %s', async kind => {
  const d = await setup(); const json = JSON.stringify(await exportCollection(d.a));
  if (kind === 'addon') await createAddonApi('test', d.b).rows('addon_test_notes').insert({ text: 'present' });
  if (kind === 'folder') await createFolder(d.b, 'present');
  if (kind === 'own') await createOwnProduct(d.b, { gameId: 'demo-game', kind: 'sealed', name: 'Synthetic', category: 'booster', languages: ['en'] });
  if (kind === 'entry') await addEntry(d.b, d.input);
  if (kind === 'snapshot') d.db.insert(collectionSnapshot).values({ userId: 'b', day: '2026-10-21', gameId: 'demo-game', kind: 'card', purchaseFallbackMinor: 0, costMinor: 0, pieces: 0, piecesWithoutValue: 0, sources: {}, recordedAt: 'now', origin: 'job', timezone: 'UTC', hint: [] }).run();
  await setAddonEnabled(d.a, 'test', false);
  await expect(restoreCollection(d.b, json)).rejects.toMatchObject({ body: { code: 'ACCOUNT_NOT_EMPTY' } });
});
test('disabled addon export still contains rows', async () => {
  const d = await populated(); await setAddonEnabled(d.a, 'test', false);
  expect((await exportCollection(d.a)).addons.test.addon_test_notes).toHaveLength(1);
});
test.each(['older', 'importing', 'unknown'])('package preconditions rollback: %s', async kind => {
  const d = await populated(); const doc = await exportCollection(d.a);
  doc.instance.packageVersions['demo-game'] = '20261022.10';
  if (kind === 'unknown') { doc.items[0].gameId = 'missing-game'; }
  else d.db.insert(catalogPackageState).values({ gameId: 'demo-game', format: 'catalog/v1', version: '20261022.9', status: kind === 'importing' ? 'importing' : 'complete', startedAt: 'now' }).run();
  await expect(restoreCollection(d.b, JSON.stringify(doc))).rejects.toMatchObject({ body: { code: kind === 'older' ? 'PACKAGE_OLDER' : kind === 'importing' ? 'PACKAGE_IMPORTING' : 'UNKNOWN_GAME' } });
  expect(await listEntries(d.b)).toEqual([]); expect(d.db.select().from(accountState).where(eq(accountState.userId, 'b')).get()).toBeUndefined();
});
test('disabled game allowed and later addon failure rolls back whole restore', async () => {
  const d = await populated(); const doc = await exportCollection(d.a);
  d.db.update(catalogGame).set({ enabled: false }).where(eq(catalogGame.id, 'demo-game')).run();
  await restoreCollection(d.b, JSON.stringify(doc)); expect(await listEntries(d.b)).toHaveLength(2);
  doc.addons.test.addon_test_notes[0].unexpected = 'bad';
  await expect(restoreCollection(d.c, JSON.stringify(doc))).rejects.toThrow();
  expect(await listEntries(d.c)).toEqual([]); expect(d.db.select().from(accountState).where(eq(accountState.userId, 'c')).get()).toBeUndefined();
});
test('oversized before parse and strict sections with unknown future section warning', async () => {
  const d = await setup();
  await expect(restoreCollection(d.b, ' '.repeat(20 * 1024 * 1024 + 1))).rejects.toMatchObject({ status: 'PAYLOAD_TOO_LARGE', body: { code: 'TOO_LARGE' } });
  const doc = await exportCollection(d.a);
  const result = await restoreCollection(d.b, JSON.stringify({ ...doc, stickers: [] })); expect(result.warnings).toContain('unknown-section:stickers');
  await expect(restoreCollection(d.c, JSON.stringify({ ...doc, account: { ...doc.account, userId: 'a' } }))).rejects.toThrow();
});
test('csv rows: BOM, semicolon, quoting and full inventory', async () => {
  const d = await populated(); const csv = await exportCsv(d.a);
  expect(csv.startsWith('\uFEFF')).toBe(true); expect(csv).toContain('1234'); expect(csv).toContain('"Synthetic; ""Folder"""'); expect(csv).toContain('"line1\nline2"'); expect(csv).toContain('Synthetic own');
});

// Nachbesserung PR #39: Formeln in Textzellen werden neutralisiert (CSV-Injection, OWASP), Zahlenspalten bleiben.
test('csv neutralises formulas in text cells, numbers stay as they are', async () => {
  const d = await setup();
  const cells = ['=1+1', '+1+1', '-1+1', '@1+1'];
  for (const [i, formula] of cells.entries()) {
    const folder = await createFolder(d.a, `${formula} f${i}`);
    const own = (await createOwnProduct(d.a, { gameId: 'demo-game', kind: 'sealed', name: `${formula} p${i}`, category: 'booster', languages: ['en'] })).ownProduct;
    await addEntry(d.a, { ownProductId: own.id, folderId: folder.id, quantity: 2, language: 'en', condition: 'sealed', purchaseMinor: 1500 + i, note: formula });
  }
  await addEntry(d.a, { ...d.input, note: '\tTab', quantity: 3 });
  await addEntry(d.a, { ...d.input, variant: 'plain', condition: 'LP', note: '\rCR' });
  const lines = (await exportCsv(d.a)).replace(/^\uFEFF/, '').trim().split('\r\n').slice(1);
  for (const [i, formula] of cells.entries()) {
    const row = lines.find(l => l.includes(`p${i}`))!;
    const fields = row.split(';');
    expect(fields[4]).toBe(`'${formula} p${i}`);
    expect(fields[12]).toBe(`'${formula} f${i}`);
    expect(fields[13]).toBe(`'${formula}`);
    expect(fields[8]).toBe('2');
    expect(fields[9]).toBe(String(1500 + i));
    expect(fields[10]).toBe('EUR');
  }
  // Status und Statusdatum (Spec Öffnen §1) folgen der Notiz, danach vier leere Verkaufsfelder (Spec Verkaufen §1) und drei leere für das Grading.
  expect(lines.some(l => l.endsWith(";'\tTab;active;;;;;;;;"))).toBe(true);
  expect(lines.some(l => l.endsWith(';"\'\rCR";active;;;;;;;;'))).toBe(true);
  // Kein Feld beginnt mehr mit einem Formelzeichen.
  for (const field of lines.flatMap(l => l.split(';'))) expect(field).not.toMatch(/^"?[=+\-@\t\r]/);
});

// Security-Check Durchgang 3: Ein Programm mit anderem Listentrenner (Komma, Tab) sieht die Anführungszeichen mitten im Feld als Text und teilt die
// Zelle am Trenner bzw. Zeilenumbruch; kein so entstandenes Feld darf mit einem Formelzeichen beginnen. Leser wie Pythons `csv.reader` (Standard):
// Anführungszeichen nur am Feldanfang, `""` darin ist ein Zeichen, nach dem schließenden geht es wörtlich weiter.
function readCsvLike(text: string, delimiter: string): string[][] {
  const rows: string[][] = []; let row: string[] = []; let field = ''; let state: 'start' | 'plain' | 'quoted' | 'after' = 'start';
  const endField = () => { row.push(field); field = ''; state = 'start'; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (state === 'quoted') {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; } else if (c === '"') state = 'after'; else field += c;
    } else if (c === delimiter) endField();
    else if (c === '\r' || c === '\n') { if (c === '\r' && text[i + 1] === '\n') i++; endField(); rows.push(row); row = []; }
    else if (c === '"' && state === 'start') state = 'quoted';
    else { field += c; if (state === 'start') state = 'plain'; }
  }
  if (field || row.length) { endField(); rows.push(row); }
  return rows;
}
test('csv: no field starts with a formula under semicolon, comma or tab as separator', async () => {
  const d = await setup();
  const notes = ['x,=1+1,y', 'x\t=1+1', 'x\n=1+1', 'x,"=1+1"', 'x,-1', 'x;@a', 'x,,+1', 'x, =1', '\t=1+1', '\r=1+1', '\t\t=1'];
  for (const [i, note] of notes.entries()) await addEntry(d.a, { ...d.input, note, quantity: 2, purchaseMinor: 100 + i });
  const csv = (await exportCsv(d.a)).replace(/^\uFEFF/, '');
  for (const delimiter of [';', ',', '\t']) {
    for (const field of readCsvLike(csv, delimiter).flat()) expect(field, `Trenner ${JSON.stringify(delimiter)}`).not.toMatch(/^[=+\-@\t\r]/);
  }
  // Mit dem eigenen Trennzeichen bleibt jede Notiz eine Zelle; ein ' steht vor Formelzeichen am Zellanfang und nach jedem Trenner.
  const own = readCsvLike(csv, ';').slice(1).map(r => r[13]);
  expect(own.sort()).toEqual(["x\t'=1+1", "x\n'=1+1", "x, =1", "x,\"'=1+1\"", "x,'-1", "x,'=1+1,y", "x,,'+1", "x;'@a", "'\t'=1+1", "'\r'=1+1", "'\t'\t'=1"].sort());
});

test.each([
  ['quantity', 0, 'INVALID_QUANTITY'], ['purchaseMinor', -1, 'INVALID_PRICE'],
  ['purchaseDate', '2026-02-30', 'INVALID_DATE'], ['note', 'x'.repeat(501), 'INVALID_NOTE'],
  ['variant', 'absent', 'INVALID_VARIANT'], ['condition', 'sealed', 'INVALID_CONDITION'],
  ['language', 'xx', 'INVALID_LANGUAGE'], ['folderId', 'foreign-folder', 'NOT_FOUND'],
] as const)('restore enforces command limits atomically: %s', async (field, value, code) => {
  const d = await populated(); const doc = await exportCollection(d.a); const entry = doc.entries.find(e => e.itemId)!;
  Object.assign(entry, { [field]: value });
  await expect(restoreCollection(d.b, JSON.stringify(doc))).rejects.toMatchObject({ body: { code } });
  expect(await listEntries(d.b)).toEqual([]); expect((await exportCollection(d.b)).folders).toEqual([]);
});
test('foreign promotion provenance is omitted without leaking private product', async () => {
  const d = await populated(); const doc = await exportCollection(d.a);
  const foreign = (await listOwnProducts(d.a))[0];
  d.db.$client.prepare('UPDATE collection_entry SET via_own_product_id=? WHERE user_id=? AND item_id IS NOT NULL').run(foreign.id, 'a');
  await addEntry(d.b, d.input);
  d.db.$client.prepare('UPDATE collection_entry SET via_own_product_id=? WHERE user_id=?').run(foreign.id, 'b');
  const exported = await exportCollection(d.b);
  expect(exported.entries[0].viaOwnProductId).toBeNull(); expect(exported.ownProducts).toEqual([]); expect(doc.ownProducts).toHaveLength(1);
});
test('unknown own card set survives restore and next export', async () => {
  const d = await setup(); const own = (await createOwnProduct(d.a, { gameId: 'demo-game', kind: 'card', name: 'Synthetic own card', setId: d.set.id, number: 'not-in-catalog', variants: ['plain'], languages: ['en'] })).ownProduct;
  await addEntry(d.a, { ownProductId: own.id, quantity: 1, variant: 'plain', language: 'en', condition: 'NM' });
  const doc = await exportCollection(d.a); doc.ownProducts[0].set!.id = 'foreign-set'; doc.ownProducts[0].set!.keys = [];
  const expected = doc.ownProducts[0].set;
  await restoreCollection(d.b, JSON.stringify(doc));
  expect((await exportCollection(d.b)).ownProducts[0].set).toEqual(expected);
});


test.each(['second', 'same'])('promoted own product round trip on %s instance keeps one private product', async instance => {
  const source = await setup();
  const { ownProduct: own } = await createOwnProduct(source.a, { gameId: 'demo-game', kind: 'sealed', name: 'Synthetic promoted', category: 'booster', languages: ['en'] });
  await addEntry(source.a, { ownProductId: own.id, quantity: 3, language: 'en', condition: 'sealed', purchaseMinor: 234 });
  const promoted = await approveOwnProduct(source.a, own.id);
  if (promoted.outcome === 'needs-admin') throw Error('promotion missing');
  const doc = await exportCollection(source.a);
  expect(doc.ownProducts).toMatchObject([{ state: 'public', promotedItemId: promoted.itemId }]);
  expect(doc.items).toMatchObject([{ id: promoted.itemId }]);
  const target = instance === 'same' ? source : await setup();
  await restoreCollection(target.b, JSON.stringify(doc));
  const products = await listOwnProducts(target.b);
  expect(products).toHaveLength(1);
  expect(products[0]).toMatchObject({ state: 'private', promotedItemId: null, name: own.name });
  const [entry] = await listEntries(target.b);
  expect(entry).toMatchObject({ quantity: 3, purchaseMinor: 234, viaOwnProductId: null,
    itemId: instance === 'same' ? promoted.itemId : null,
    ownProductId: instance === 'same' ? null : products[0].id });
  const again = await exportCollection(target.b);
  expect(again.ownProducts).toHaveLength(1);
  expect(again.entries[0].ownProductId).toBe(entry.ownProductId);
});

test('restored snapshot treats an unknown source as off, retaining raw sums', async () => {
  const source = await populated(); const doc = await exportCollection(source.a);
  Object.assign(doc.snapshots[0], { purchaseFallbackMinor: 100, costMinor: 700, pieces: 4, priceDay: '2026-10-21',
    sources: { 'unknown-on-target': { market_minor: 9000, pieces: 3, purchase_minor: 600, pieces_without_purchase: 1 } } });
  const target = await setup();
  await restoreCollection(target.b, JSON.stringify(doc));
  expect((await snapshotSeries(target.b, { from: '2026-10-21', to: '2026-10-21' }))[0]).toMatchObject({
    valueMinor: 700, purchaseFallbackMinor: 700, pieces: 4, piecesWithoutValue: 1, market: {}, priceDay: null, hints: ['source-off'],
  });
  expect((await exportCollection(target.b)).snapshots[0]).toMatchObject({ ...doc.snapshots[0], origin: 'restored' });
});
// Spec §12 Punkt 11: auch nach dem Wiederherstellen zeigt ein ausgeschaltetes Cardmarket keine Cardmarket-Werte, sondern die
// Kaufpreis-Summe derselben Stücke jenes Tages; die Rohsummen bleiben und gelten nach dem Einschalten wieder.
test('restored snapshot with Cardmarket off on the target shows that day’s purchase sum, never a Cardmarket value', async () => {
  const source = await populated(); const doc = await exportCollection(source.a);
  Object.assign(doc.snapshots[0], { purchaseFallbackMinor: 100, costMinor: 700, pieces: 4, priceDay: '2026-10-21',
    sources: { cardmarket: { market_minor: 9000, pieces: 3, purchase_minor: 600, pieces_without_purchase: 1 } } });
  const target = await setup(); await setSourceEnabled(target.a, 'cardmarket', false);
  await restoreCollection(target.b, JSON.stringify(doc));
  const day = async () => (await snapshotSeries(target.b, { from: '2026-10-21', to: '2026-10-21' }))[0];
  expect(await day()).toMatchObject({ valueMinor: 700, purchaseFallbackMinor: 700, pieces: 4, piecesWithoutValue: 1, market: {}, priceDay: null });
  expect(JSON.stringify(await day())).not.toContain('9000');
  await setSourceEnabled(target.a, 'cardmarket', true);
  expect(await day()).toMatchObject({ valueMinor: 9100, purchaseFallbackMinor: 100, market: { cardmarket: { minor: 9000, pieces: 3 } }, priceDay: '2026-10-21' });
});

// M5b1-Nachbesserung: Stücke mit bekanntem Kaufpreis reisen mit; ein älterer Export ohne Angabe bleibt „unbekannt“.
test('cost pieces survive export and restore; an older export without them restores as unknown', async () => {
  const source = await populated(); const doc = await exportCollection(source.a);
  doc.snapshots[0].costPieces = 2;
  const target = await setup(); await restoreCollection(target.b, JSON.stringify(doc));
  expect((await exportCollection(target.b)).snapshots[0].costPieces).toBe(2);
  const older = await exportCollection(source.a); delete older.snapshots[0].costPieces; older.exportId = 'older-export';
  const other = await setup(); await restoreCollection(other.b, JSON.stringify(older));
  expect((await exportCollection(other.b)).snapshots[0].costPieces).toBeNull();
});

// Plan Preise T4.7a: Kaufpreis als Minor je Stück mit eigener Währungsspalte, nie fest EUR.
test('csv: purchase price in minor units with its own currency column', async () => {
  const d = await setup();
  await addEntry(d.a, { ...d.input, purchaseMinor: 1250, purchaseCurrency: 'EUR' });
  await addEntry(d.a, { ...d.input, condition: 'LP', purchaseMinor: 999, purchaseCurrency: 'USD' });
  await addEntry(d.a, { ...d.input, condition: 'EX' });
  const [head, ...lines] = (await exportCsv(d.a)).replace(/^﻿/, '').trim().split('\r\n');
  const columns = head.split(';');
  expect(columns).not.toContain('Kaufpreis (Minor EUR je Stück)');
  const price = columns.indexOf('Kaufpreis (Minor je Stück)'); const currency = columns.indexOf('Währung');
  expect(price).toBeGreaterThan(-1); expect(currency).toBe(price + 1);
  const cells = lines.map(l => l.split(';')).map(f => [f[7], f[price], f[currency]]);
  expect(cells).toEqual(expect.arrayContaining([['NM', '1250', 'EUR'], ['LP', '999', 'USD'], ['EX', '', 'EUR']]));
});

// #102: Wiederherstellen nimmt höchstens so viele Posten-Zeilen an wie die Obergrenze je Konto; darüber bleibt das Konto leer. Mit der
// Byte-Grenze von höchstens 20 MiB passen heute keine 100.000 Posten in eine Datei; die Prüfung hält, falls sich das ändert. Der Test gibt
// das große Dokument deshalb direkt hinter dem Parser hinein.
afterEach(() => { vi.restoreAllMocks(); });
test('a restore with more entries than ENTRY_ROWS_MAX is refused with ENTRIES_FULL and leaves the account empty', async () => {
  const d = await populated(); const doc = await exportCollection(d.a);
  const template = doc.entries.find(e => e.itemId)!;
  const parsed = format.parseExport(JSON.parse(JSON.stringify(doc)));
  vi.spyOn(format, 'parseExport').mockReturnValue({ ...parsed, snapshots: [], entries: Array.from({ length: ENTRY_ROWS_MAX + 1 }, (_, i) => ({ ...template, id: `e${i}` })) });
  await expect(restoreCollection(d.b, JSON.stringify(doc))).rejects.toMatchObject({ body: { code: 'ENTRIES_FULL' } });
  vi.restoreAllMocks();
  const after = await exportCollection(d.b);
  expect(after.entries).toEqual([]); expect(after.folders).toEqual([]);
  expect(d.db.select().from(accountState).where(eq(accountState.userId, 'b')).get()).toBeUndefined();
});
