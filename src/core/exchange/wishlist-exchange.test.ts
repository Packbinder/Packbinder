import { eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { collectionDb } from '../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { addEntry } from '../collection/commands';
import { addWish } from '../collection/wishlist';
import { catalogAlias, catalogItem } from '../db/schema/catalog';
import { wishlistItem } from '../db/schema/collection';
import { applyCatalogAlias } from '../userdata/instance/catalog-alias';
import { runInTransaction } from '../db/tx';
import { exportCollection } from './export';
import { restoreCollection } from './restore';
import { importPlan } from './import';
import type { ImportPlan } from './import-plan';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());
const wishes = (d: Awaited<ReturnType<typeof collectionDb>>, userId: string) => d.db.select().from(wishlistItem).where(eq(wishlistItem.userId, userId)).all();

// Spec Wunschliste §1: eigener Abschnitt mit Objekt-Metadaten, neue IDs, unbekannte Objekte fallen weg und werden gezählt.
test('export and restore carry wishes with new ids and count objects the target does not know', async () => {
  const d = await collectionDb(tmp(), cleanup);
  const plain = (await addWish(d.a, { itemId: d.item.id, variant: 'plain', language: 'en', note: 'Synthetic' })).wish;
  await addWish(d.a, { itemId: 'sealed-item' });
  const file = await exportCollection(d.a);
  expect(file.wishlist?.rows).toHaveLength(2);
  // Das Objekt des Wunsches steht nur im Abschnitt: Es zählt nicht als Objekt der Posten.
  expect(file.items).toEqual([]);
  expect(file.wishlist?.items.map(i => i.id).sort()).toEqual([d.item.id, 'sealed-item'].sort());
  const gone = structuredClone(file);
  gone.wishlist!.items.find(i => i.id === 'sealed-item')!.id = 'unknown-item';
  gone.wishlist!.rows.find(r => r.itemId === 'sealed-item')!.itemId = 'unknown-item';
  const result = await restoreCollection(d.b, JSON.stringify(gone));
  expect(result).toEqual({ warnings: [], wishlistDropped: 1 });
  const restored = wishes(d, 'b');
  expect(restored).toMatchObject([{ itemId: d.item.id, variant: 'plain', language: 'en', note: 'Synthetic', createdAt: plain.createdAt }]);
  expect(restored[0].id).not.toBe(plain.id);
});

test('restoring without a wishlist section (older export) answers as before', async () => {
  const d = await collectionDb(tmp(), cleanup);
  await addEntry(d.a, d.input);
  const file = await exportCollection(d.a); delete file.wishlist;
  await expect(restoreCollection(d.b, JSON.stringify(file))).resolves.toEqual({ warnings: [] });
  expect(wishes(d, 'b')).toEqual([]);
});

test('a wish whose variant the target object lacks stays without variant; two wishes meeting that way count once', async () => {
  const d = await collectionDb(tmp(), cleanup);
  await addWish(d.a, { itemId: d.item.id, variant: 'plain' });
  await addWish(d.a, { itemId: d.item.id });
  const file = await exportCollection(d.a);
  file.wishlist!.rows.find(r => r.variant === 'plain')!.variant = 'not-here';
  await expect(restoreCollection(d.b, JSON.stringify(file))).resolves.toEqual({ warnings: [] });
  expect(wishes(d, 'b')).toMatchObject([{ itemId: d.item.id, variant: null }]);
});

test('a restore with more than the limit is refused, another account owner never appears', async () => {
  const d = await collectionDb(tmp(), cleanup);
  await addWish(d.a, { itemId: d.item.id });
  const file = await exportCollection(d.a);
  file.wishlist!.rows = Array.from({ length: 5001 }, (_, i) => ({ ...file.wishlist!.rows[0], id: `w${i}`, language: `l${i}` }));
  await expect(restoreCollection(d.b, JSON.stringify(file))).rejects.toMatchObject({ body: { code: 'INVALID_EXPORT' } });
  expect(wishes(d, 'b')).toEqual([]);
});

// Spec Wunschliste §1: Wünsche blockieren `--replace-import` nicht und überstehen das Ersetzen; das Manifest bleibt unberührt.
test('replacing an import keeps the wishes', async () => {
  const d = await collectionDb(tmp(), cleanup);
  const plan = (note: string): ImportPlan => ({ folders: [], ownProducts: [], entries: [{ itemId: d.item.id, ownProductRef: null, quantity: 1, language: 'en', variant: 'plain', condition: 'NM', purchaseMinor: 150, purchaseCurrency: 'EUR', purchaseDate: null, folderRef: null, note }] });
  await addWish(d.c, { itemId: d.item.id });
  // Auch der erste Import läuft trotz vorhandener Wünsche.
  expect((await importPlan(d.c, plan('first'), { marker: 'synthetic-import:first' })).status).toBe('imported');
  const second = await importPlan(d.c, plan('second'), { marker: 'synthetic-import:second', replace: {} });
  expect(second.status).toBe('replaced');
  expect(second.target.kept).toContain('wishlist_item');
  expect(wishes(d, 'c')).toHaveLength(1);
});

// Spec Wunschliste §1: der Eintrag folgt dem Ziel wie ein Posten; ergibt das eine Dublette, bleibt der ältere.
test('a register alias moves wishes, the older one survives a double, unknown traits fall back to no choice', async () => {
  const d = await collectionDb(tmp(), cleanup);
  d.db.insert(catalogItem).values({ ...d.item, id: 'item-new', number: 'new', numberKey: 'new', slug: 'synthetic-new', variants: ['plain'], languages: ['en'] }).run();
  const insert = (id: string, userId: string, itemId: string, variant: string | null, language: string | null, createdAt: string) =>
    d.db.insert(wishlistItem).values({ id, userId, itemId, variant, language, createdAt }).run();
  insert('older', 'a', d.item.id, 'plain', null, '2026-01-01T00:00:00.000Z');
  insert('newer', 'a', 'item-new', 'plain', null, '2026-02-01T00:00:00.000Z');
  insert('kept-old', 'a', 'item-new', null, null, '2026-01-01T00:00:00.000Z');
  insert('reverse', 'a', d.item.id, 'reverse', null, '2026-03-01T00:00:00.000Z');
  insert('other', 'b', d.item.id, 'reverse', 'de', '2026-03-01T00:00:00.000Z');
  const ok = runInTransaction(d.db, tx => applyCatalogAlias(tx, 'demo-game', '20261101.1', { oldId: d.item.id, newId: 'item-new', reason: 'synthetic', createdAt: '2026-11-01T00:00:00.000Z' }));
  expect(ok).toBe(true);
  expect(d.db.select().from(catalogAlias).all()).toHaveLength(1);
  // „plain“: der ältere bleibt. „reverse“ gibt es am Ziel nicht: wird „egal“ und trifft den älteren Eintrag ohne Variante.
  expect(wishes(d, 'a').map(w => [w.id, w.itemId, w.variant]).sort()).toEqual([['kept-old', 'item-new', null], ['older', 'item-new', 'plain']]);
  // Fremdes Konto unabhängig; Merkmale, die das Ziel nicht kennt, fallen weg.
  expect(wishes(d, 'b').map(w => [w.id, w.itemId, w.variant, w.language])).toEqual([['other', 'item-new', null, null]]);
});
