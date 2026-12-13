import { eq } from 'drizzle-orm';
import { vi } from 'vitest';
import type { UserContext } from '../../src/core/auth/types';
import type { Db } from '../../src/core/db/client';
import { collectionEntry, collectionFolder, ownProduct, catalogConfirmation, accountRate, accountState, importPending, orderImportKey, entryPhoto, photoRestore, photoRelease, wishlistItem, catalogCorrectionProposal } from '../../src/core/db/schema/collection';
import { accountCurrency, accountValueRule, collectionSnapshot } from '../../src/core/db/schema/pricing';
import { monthlyReportToken, userPreference, userTheme } from '../../src/core/db/schema/themes';
import { idea, ideaProposal, ideaVote } from '../../src/core/db/schema/ideas';
import { user } from '../../src/core/db/schema/auth';
import { catalogGame, catalogItem, catalogSet } from '../../src/core/db/schema/catalog';
import { applyBatch, createApplyRun } from '../../src/core/catalog/apply';
import { catalogDb, moduleFixture, setRecord, card } from './catalog';

export function seedCollectionUserRows(db: Db, userId: string) {
  const ownId = `u_${userId}`; const folderId = `folder-${userId}`;
  db.insert(collectionFolder).values({ id: folderId, userId, name: 'Synthetic', nameKey: 'synthetic', createdAt: 'now' }).run();
  db.insert(ownProduct).values({ id: ownId, userId, gameId: 'demo-game', kind: 'sealed', name: 'Synthetic', category: 'booster', languages: ['en'], variants: [], createdAt: 'now' }).run();
  db.insert(collectionEntry).values({ id: `entry-${userId}`, userId, ownProductId: ownId, folderId, quantity: 1, language: 'en', condition: 'sealed', createdAt: 'now', updatedAt: 'now' }).run();
  db.insert(importPending).values({ id: `pending-${userId}`, userId, reason: 'unmatched-no-id', kind: 'card', gameId: 'demo-game', name: 'Synthetic', quantity: 1, folderId,
    openedFromEntryId: `entry-${userId}`, createdAt: 'now' }).run();
  db.insert(orderImportKey).values({ userId, key: `synthetic-order-${userId}`, createdAt: 'now' }).run();
  db.insert(entryPhoto).values({ entryId: `entry-${userId}`, userId, hash: 'synthetic', bytes: 1, createdAt: 'now' }).run();
  db.insert(photoRestore).values({ userId, oldEntryId: 'synthetic-old', newEntryId: `entry-${userId}`, createdAt: 'now' }).run();
  // Antrag auf Fotofreigabe braucht ein Katalogobjekt; ohne eines entsteht ein synthetisches Sealed-Objekt.
  const game = db.select({ id: catalogGame.id }).from(catalogGame).get()!.id;
  db.insert(catalogItem).values({ id: 'synthetic-release-item', gameId: game, kind: 'sealed', slug: 'synthetic/release', nameEn: 'Synthetic', nameSearch: 'synthetic', fieldOrigin: {}, createdAt: 'now', updatedAt: 'now' }).onConflictDoNothing().run();
  db.insert(photoRelease).values({ id: `release-${userId}`, userId, itemId: 'synthetic-release-item', hash: 'synthetic', file: 'shared/synthetic-release-item/synthetic.webp', createdAt: 'now' }).run();
  db.insert(catalogCorrectionProposal).values({ id: `correction-${userId}`, userId, itemId: 'synthetic-release-item', field: 'nameEn', value: 'Synthetic corrected', createdAt: 'now' }).run();
  db.insert(wishlistItem).values({ id: `wish-${userId}`, userId, itemId: 'synthetic-release-item', createdAt: 'now' }).run();
  db.insert(catalogConfirmation).values({ id: `confirmation-${userId}`, userId, subjectKind: 'candidate', subjectId: 'synthetic-candidate', createdAt: 'now' }).run();
  db.insert(accountRate).values({ userId, kind: 'entry', window: '2026-10-22T12', count: 1 }).run();
  db.insert(collectionSnapshot).values({ userId, day: '2026-10-22', gameId: 'demo-game', kind: 'sealed', purchaseFallbackMinor: 123, costMinor: 123, pieces: 1, piecesWithoutValue: 0, sources: {}, priceDay: null, recordedAt: '2026-10-22T12:00:00Z', origin: 'job', timezone: 'Europe/Berlin', hint: [] }).run();
  db.insert(accountState).values({ userId, restoredExportId: 'synthetic-export' }).run();
  db.insert(userTheme).values({ id: `theme-${userId}`, userId, kind: 'file', data: '{}', createdAt: 'now', updatedAt: 'now' }).run();
  db.insert(userPreference).values({ userId, themeId: `theme-${userId}`, mode: 'dark' }).run();
  db.insert(monthlyReportToken).values({ userId, tokenHash: `synthetic-hash-${userId}`, createdAt: 'now' }).run();
  db.insert(accountCurrency).values({ userId, currencies: ['EUR'] }).run();
  db.insert(accountValueRule).values({ userId, kind: 'condition', key: 'EX', percent: 85 }).run();
  db.insert(idea).values({ id: `idea-${userId}`, titleDe: 'Synthetic', createdAt: 'now', updatedAt: 'now' }).run();
  db.insert(ideaVote).values({ userId, ideaId: `idea-${userId}`, createdAt: 'now' }).run();
  db.insert(ideaProposal).values({ id: `proposal-${userId}`, userId, locale: 'de', title: 'Synthetic', body: '', state: 'approved', ideaId: `idea-${userId}`, createdAt: 'now' }).run();
}

export async function collectionDb(dir: string, cleanup: (fn: () => unknown) => void) {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  const db = await catalogDb(dir, cleanup);
  const now = new Date('2026-09-01T12:00:00Z');
  db.insert(user).values(['a', 'b', 'c'].map(id => ({ id, email: `${id}@example.test`, name: `Synthetic ${id}`, emailVerified: true, role: id === 'a' ? 'admin' : 'user', country: 'DE', createdAt: now, updatedAt: now }))).run();
  applyBatch(db, createApplyRun(moduleFixture, { now }), [setRecord, card()]);
  const item = db.select().from(catalogItem).get()!;
  const set = db.select().from(catalogSet).get()!;
  db.insert(catalogItem).values({ ...item, id: 'sealed-item', kind: 'sealed', setId: null, number: null, numberKey: null, variants: null, category: 'booster' }).run();
  const ctx = (id: string): UserContext => ({ userId: id, role: id === 'a' ? 'admin' : 'user', db });
  return { db, a: ctx('a'), b: ctx('b'), c: ctx('c'), item, set,
    input: { itemId: item.id, quantity: 1, language: 'en', variant: 'plain', condition: 'NM' },
    retire: () => db.update(catalogItem).set({ status: 'retired' }).where(eq(catalogItem.id, item.id)).run() };
}

/**
 * Besitz vor allen Abrufen des Tests (`owned_since`): für Tests, die nicht den Besitzbeginn prüfen. Bei Hobby und Sammler zählt ein
 * Marktwert sonst erst ab dem ersten eigenen Abruf nach der Anlage (Spec Preise §2, Entscheid Oliver 25.10.2026).
 */
export function ownedEarly(db: Db, since = '2026-01-01T00:00:00.000Z'): void { db.update(collectionEntry).set({ ownedSince: since }).run(); }
