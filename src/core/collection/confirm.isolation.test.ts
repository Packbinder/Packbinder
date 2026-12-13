import { eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { collectionDb } from '../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { user } from '../db/schema/auth';
import { catalogCandidate, catalogGame } from '../db/schema/catalog';
import { collectionEntry, ownProduct } from '../db/schema/collection';
import { addEntry } from './commands';
import { confirm, listUnclassified, listUnconfirmed, reviewState } from './confirm';
import { createOwnProduct } from './products';

// Bestätigen (Plan M5, B2a; Spec §6): Die Liste zeigt absichtlich Produkte anderer Konten, aber nie die eigenen und
// nie Eigentümer, Nutzer-IDs, E-Mails oder Quellen-URLs. expectIsolation passt nicht (fremde IDs sind hier gewollt);
// deshalb dieser Zwei-Konten-Test.
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });
const sealed = (name: string, path: string) => ({ gameId: 'demo-game', kind: 'sealed' as const, name, category: 'booster', languages: ['en'],
  sourceRef: { source: 'demo-source', url: `https://example.test/${path}`, evidence: 'none' as const } });

async function setup() {
  const data = await collectionDb(tmp(), cleanup);
  for (const ctx of [data.a, data.b]) for (let n = 0; n < 5; n++) await addEntry(ctx, { ...data.input, purchaseMinor: n });
  const ofA = (await createOwnProduct(data.a, sealed('Synthetic of A', 'path-of-a'))).ownProduct;
  const ofB = (await createOwnProduct(data.b, sealed('Synthetic of B', 'path-of-b'))).ownProduct;
  return { ...data, ofA, ofB };
}

test('listUnconfirmed leaves out the own products of a user; the admin also sees own products', async () => {
  const { a, b, ofA, ofB } = await setup();
  expect((await listUnconfirmed(b)).map(row => row.id)).toEqual([ofA.id]);
  // Entscheid Oliver 22.10.2026: Der Admin bestätigt allein, auch eigene Produkte.
  expect((await listUnconfirmed(a)).map(row => row.id).sort()).toEqual([ofA.id, ofB.id].sort());
});

test('the projection names neither owner, user ids, e-mails nor source urls', async () => {
  const { a, b } = await setup();
  for (const ctx of [a, b]) {
    const text = JSON.stringify(await listUnconfirmed(ctx));
    for (const secret of ['userId', 'sourceRef', 'path-of-a', 'path-of-b', 'example.test', '"a"', '"b"', 'Synthetic a', 'Synthetic b']) expect(text).not.toContain(secret);
  }
});

test('the review state follows the confirmation rule and never throws', async () => {
  const canConfirm = async (ctx: Parameters<typeof reviewState>[0]) => (await reviewState(ctx)).eligible;
  const { a, b, c, db } = await setup();
  expect(await canConfirm(b)).toBe(true);
  expect(await canConfirm(c)).toBe(false);
  db.update(user).set({ createdAt: new Date() }).where(eq(user.id, b.userId)).run();
  expect(await canConfirm(b)).toBe(false);
  // Der Admin darf immer bestätigen, auch mit frischem Konto ohne Posten (Entscheid Oliver 22.10.2026).
  db.update(user).set({ createdAt: new Date() }).where(eq(user.id, a.userId)).run();
  db.delete(collectionEntry).where(eq(collectionEntry.userId, a.userId)).run();
  expect(await canConfirm(a)).toBe(true);
});

test('a fresh admin without entries confirms a foreign and an own product alone', async () => {
  const { a, db, ofA, ofB } = await setup();
  db.update(user).set({ createdAt: new Date() }).where(eq(user.id, a.userId)).run();
  db.delete(collectionEntry).where(eq(collectionEntry.userId, a.userId)).run();
  expect(await confirm(a, { kind: 'own_product', id: ofB.id })).toEqual({ outcome: 'promoted' });
  expect(await confirm(a, { kind: 'own_product', id: ofA.id })).toEqual({ outcome: 'promoted' });
  expect(await listUnconfirmed(a)).toEqual([]);
});

test('a direct request of an account that may not confirm is NOT_ELIGIBLE; a user owner never confirms', async () => {
  const { b, c, db, ofA, ofB } = await setup();
  await expect(listUnconfirmed(c)).rejects.toMatchObject({ body: { code: 'NOT_ELIGIBLE' } });
  await expect(confirm(c, { kind: 'own_product', id: ofA.id })).rejects.toMatchObject({ body: { code: 'NOT_ELIGIBLE' } });
  await expect(confirm(b, { kind: 'own_product', id: ofB.id })).rejects.toMatchObject({ body: { code: 'NOT_ELIGIBLE' } });
  db.update(user).set({ createdAt: new Date() }).where(eq(user.id, b.userId)).run();
  await expect(confirm(b, { kind: 'own_product', id: ofA.id })).rejects.toMatchObject({ body: { code: 'NOT_ELIGIBLE' } });
});

test('CONFIRM_LIMIT_PER_HOUR applies to confirmations', async () => {
  vi.stubEnv('CONFIRM_LIMIT_PER_HOUR', '1');
  const { a, b, ofB } = await setup();
  const second = (await createOwnProduct(b, sealed('Synthetic second of B', 'second'))).ownProduct;
  expect(await confirm(a, { kind: 'own_product', id: ofB.id })).toEqual({ outcome: 'promoted' });
  await expect(confirm(a, { kind: 'own_product', id: second.id })).rejects.toMatchObject({ body: { code: 'RATE_LIMITED' } });
});

// Prüfen nur in eigenen Spielen (Entscheid Oliver 23.10.2026): Ein Konto sieht und bestätigt nur Produkte und Kandidaten der
// Spiele, in denen es selbst Posten hat und die eingeschaltet sind. Die Admin-Liste „noch nicht eingeordnet“ bleibt ungefiltert.
async function twoGames() {
  const data = await setup();
  const { db, a, b } = data;
  db.insert(catalogGame).values(['pokemon', 'magic'].map(id => ({ id, kind: 'full' as const, enabled: true, updatedAt: 'now' }))).run();
  // b sammelt nur Pokémon: die Demo-Posten aus setup() werden auf ein eigenes Pokémon-Produkt umgehängt.
  const own = (userId: string, gameId: string, name: string) => {
    const id = `u_${gameId}-${userId}`;
    db.insert(ownProduct).values({ id, userId, gameId, kind: 'sealed', name, category: 'booster', languages: ['en'], variants: [], createdAt: 'now' }).run();
    return id;
  };
  const pokemonOfB = own(b.userId, 'pokemon', 'Synthetic pokemon of B');
  db.update(collectionEntry).set({ itemId: null, ownProductId: pokemonOfB }).where(eq(collectionEntry.userId, b.userId)).run();
  const magicOfA = own(a.userId, 'magic', 'Synthetic magic of A');
  const pokemonOfA = own(a.userId, 'pokemon', 'Synthetic pokemon of A');
  db.insert(catalogCandidate).values([['magic', 'cand-magic'], ['pokemon', 'cand-pokemon']].map(([gameId, id]) => ({ id, gameId, kind: 'sealed' as const,
    record: { type: 'synthetic' }, recordHash: id, reason: 'fixture', createdAt: 'now' }))).run();
  return { ...data, magicOfA, pokemonOfA };
}

test('an account with only Pokémon entries sees and confirms no Magic product or candidate', async () => {
  const { b, magicOfA, pokemonOfA, ofA } = await twoGames();
  const ids = (await listUnconfirmed(b)).map(row => row.id).sort();
  expect(ids).toEqual(['cand-pokemon', pokemonOfA].sort());
  expect(ids).not.toContain(ofA.id);
  await expect(confirm(b, { kind: 'own_product', id: magicOfA })).rejects.toMatchObject({ body: { code: 'NOT_ELIGIBLE' } });
  await expect(confirm(b, { kind: 'candidate', id: 'cand-magic' })).rejects.toMatchObject({ body: { code: 'NOT_ELIGIBLE' } });
  await expect(confirm(b, { kind: 'own_product', id: ofA.id })).rejects.toMatchObject({ body: { code: 'NOT_ELIGIBLE' } });
  expect(await confirm(b, { kind: 'own_product', id: pokemonOfA })).toEqual({ outcome: 'recorded' });
});

test('a game switched off in the instance leaves the review list, even with own entries', async () => {
  const { b, db, pokemonOfA } = await twoGames();
  db.update(catalogGame).set({ enabled: false }).where(eq(catalogGame.id, 'pokemon')).run();
  expect(await listUnconfirmed(b)).toEqual([]);
  await expect(confirm(b, { kind: 'own_product', id: pokemonOfA })).rejects.toMatchObject({ body: { code: 'NOT_ELIGIBLE' } });
  expect(await reviewState(b)).toMatchObject({ eligible: true, open: 0 });
});

test('the admin list stays unfiltered; in the review the admin sees own games only but still confirms alone', async () => {
  const { a, ofA, ofB, magicOfA, pokemonOfA } = await twoGames();
  // a hat Posten nur im Demo-Spiel: im Prüfen nur dessen Produkte, in der Verwaltung alles.
  expect((await listUnconfirmed(a)).map(row => row.id).sort()).toEqual([ofA.id, ofB.id].sort());
  const unclassified = await listUnclassified(a);
  expect(unclassified.ownProducts.map(row => row.id)).toEqual(expect.arrayContaining([ofA.id, ofB.id, magicOfA, pokemonOfA]));
  expect(unclassified.candidates.map(row => row.id).sort()).toEqual(['cand-magic', 'cand-pokemon']);
  // Der synthetische Kandidat ist kein gültiger Datensatz; entscheidend ist, dass die Prüfung des Spiels den Admin nicht aufhält.
  const outcome = await confirm(a, { kind: 'candidate', id: 'cand-magic' }).catch((error: { body?: { code?: string } }) => error.body?.code);
  expect(outcome).not.toBe('NOT_ELIGIBLE');
});

test('reviewState counts open work only for eligible accounts and names only the own progress', async () => {
  const { a, b, c, db } = await twoGames();
  expect(await reviewState(a)).toMatchObject({ eligible: true, admin: true, open: 2 });
  expect(await reviewState(b)).toMatchObject({ eligible: true, admin: false, open: 2 });
  expect(await reviewState(c)).toEqual({ eligible: false, admin: false, open: 0, entries: 0, minEntries: 5, minAgeDays: 14, daysLeft: 0 });
  db.update(user).set({ createdAt: new Date(Date.now() - 5 * 86400000) }).where(eq(user.id, b.userId)).run();
  db.delete(collectionEntry).where(eq(collectionEntry.id, db.select().from(collectionEntry).where(eq(collectionEntry.userId, b.userId)).get()!.id)).run();
  expect(await reviewState(b)).toEqual({ eligible: false, admin: false, open: 0, entries: 4, minEntries: 5, minAgeDays: 14, daysLeft: 9 });
});
