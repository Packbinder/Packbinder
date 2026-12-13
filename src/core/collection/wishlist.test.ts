import { eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { collectionDb, seedCollectionUserRows } from '../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { deleteUserRows } from '../auth/account';
import { catalogGame, catalogItem } from '../db/schema/catalog';
import { wishlistItem } from '../db/schema/collection';
import { createOwnProduct } from './products';
import { addWish, removeWish, toggleWish, updateWish, WISHLIST_MAX } from './wishlist';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());
const twoVariants = async () => { const d = await collectionDb(tmp(), cleanup); d.db.update(catalogItem).set({ variants: ['plain', 'reverse'] }).where(eq(catalogItem.id, d.item.id)).run(); return d; };
const rows = (db: Awaited<ReturnType<typeof collectionDb>>['db'], userId: string) => db.select().from(wishlistItem).where(eq(wishlistItem.userId, userId)).all();

test('adding a wish needs a catalog object, valid traits and a short note; a double returns the existing wish', async () => {
  const d = await twoVariants();
  const first = await addWish(d.a, { itemId: d.item.id });
  expect(first).toMatchObject({ created: true, wish: { itemId: d.item.id, variant: null, language: null, note: null } });
  const again = await addWish(d.a, { itemId: d.item.id });
  expect(again).toMatchObject({ created: false, wish: { id: first.wish.id } });
  expect(rows(d.db, 'a')).toHaveLength(1);
  // Variante und Sprache sind eigene Merkmale des Wunsches.
  expect((await addWish(d.a, { itemId: d.item.id, variant: 'plain', language: 'en', note: ' Synthetic ' })).wish).toMatchObject({ variant: 'plain', language: 'en', note: 'Synthetic' });
  await expect(addWish(d.a, { itemId: d.item.id, variant: 'unknown' })).rejects.toMatchObject({ body: { code: 'INVALID_VARIANT' } });
  await expect(addWish(d.a, { itemId: d.item.id, language: 'xx' })).rejects.toMatchObject({ body: { code: 'INVALID_LANGUAGE' } });
  await expect(addWish(d.a, { itemId: d.item.id, variant: 'reverse', note: 'x'.repeat(201) })).rejects.toMatchObject({ body: { code: 'INVALID_WISH_NOTE' } });
  await expect(addWish(d.a, { itemId: 'sealed-item', variant: 'plain' })).rejects.toMatchObject({ body: { code: 'INVALID_VARIANT' } });
  await expect(addWish(d.a, { itemId: 'missing' })).rejects.toMatchObject({ body: { code: 'NOT_FOUND' } });
});

test('own products do not go on the wishlist; retired objects and disabled games neither', async () => {
  const d = await collectionDb(tmp(), cleanup);
  const own = await createOwnProduct(d.a, { gameId: 'demo-game', kind: 'sealed', name: 'Synthetic own', category: 'booster', languages: ['en'] });
  await expect(addWish(d.a, { itemId: own.ownProduct.id })).rejects.toMatchObject({ body: { code: 'NOT_FOUND' } });
  d.db.update(catalogGame).set({ enabled: false }).where(eq(catalogGame.id, 'demo-game')).run();
  await expect(addWish(d.a, { itemId: d.item.id })).rejects.toMatchObject({ body: { code: 'NOT_FOUND' } });
  d.db.update(catalogGame).set({ enabled: true }).where(eq(catalogGame.id, 'demo-game')).run();
  d.retire();
  await expect(addWish(d.a, { itemId: d.item.id })).rejects.toMatchObject({ body: { code: 'NOT_FOUND' } });
});

test('changing a wish keeps it unique; removing only touches the own account', async () => {
  const d = await twoVariants();
  const plain = (await addWish(d.a, { itemId: d.item.id, variant: 'plain' })).wish;
  const free = (await addWish(d.a, { itemId: d.item.id })).wish;
  await expect(updateWish(d.a, free.id, { variant: 'plain', language: null, note: null })).rejects.toMatchObject({ body: { code: 'WISH_EXISTS' } });
  expect(await updateWish(d.a, free.id, { variant: 'reverse', language: 'de', note: 'Synthetic' })).toMatchObject({ variant: 'reverse', language: 'de', note: 'Synthetic' });
  await expect(updateWish(d.b, plain.id, { variant: null, language: null, note: null })).rejects.toMatchObject({ body: { code: 'NOT_FOUND' } });
  await expect(removeWish(d.b, plain.id)).rejects.toMatchObject({ body: { code: 'NOT_FOUND' } });
  await removeWish(d.a, plain.id);
  expect(rows(d.db, 'a').map(r => r.id)).toEqual([free.id]);
});

test('the toggle adds a wish without traits and removes every wish of the object', async () => {
  const d = await collectionDb(tmp(), cleanup);
  expect(await toggleWish(d.a, d.item.id)).toEqual({ wished: true });
  expect(rows(d.db, 'a')).toMatchObject([{ variant: null, language: null }]);
  await addWish(d.a, { itemId: d.item.id, variant: 'plain' });
  expect(await toggleWish(d.a, d.item.id)).toEqual({ wished: false });
  expect(rows(d.db, 'a')).toEqual([]);
});

test('at most 5000 wishes per account, the existing wish still answers', async () => {
  const d = await collectionDb(tmp(), cleanup);
  const first = (await addWish(d.a, { itemId: d.item.id })).wish;
  d.db.insert(wishlistItem).values(Array.from({ length: WISHLIST_MAX - 1 }, (_, i) => ({ id: `w${i}`, userId: 'a', itemId: 'sealed-item', language: `l${i}`, createdAt: 'now' }))).run();
  expect(WISHLIST_MAX).toBe(5000);
  await expect(addWish(d.a, { itemId: d.item.id, variant: 'plain' })).rejects.toMatchObject({ body: { code: 'WISHLIST_FULL' } });
  await expect(toggleWish(d.b, d.item.id)).resolves.toEqual({ wished: true });
  expect((await addWish(d.a, { itemId: d.item.id })).wish.id).toBe(first.id);
});

test('account deletion removes the wishes; a deleted catalog object takes its wishes along', async () => {
  const d = await collectionDb(tmp(), cleanup);
  seedCollectionUserRows(d.db, 'c');
  expect(rows(d.db, 'c').length).toBeGreaterThan(0);
  deleteUserRows(d.db, 'c');
  expect(rows(d.db, 'c')).toEqual([]);
  // Löschen eines lokalen Objekts (Rücknahme einer Beförderung) darf am Wunsch nicht scheitern.
  d.db.insert(catalogItem).values({ ...d.item, id: 'local', number: 'x', numberKey: 'x', slug: 'local', sourceKeys: undefined } as never).run();
  await addWish(d.b, { itemId: 'local' });
  d.db.delete(catalogItem).where(eq(catalogItem.id, 'local')).run();
  expect(rows(d.db, 'b')).toEqual([]);
});
