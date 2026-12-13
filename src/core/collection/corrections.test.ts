import { and, eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { collectionDb } from '../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { user } from '../db/schema/auth';
import { catalogCorrection, catalogItem } from '../db/schema/catalog';
import { catalogConfirmation, catalogCorrectionProposal, wishlistItem } from '../db/schema/collection';
import type { UserContext } from '../auth/types';
import { deleteUserRows } from '../auth/account';
import { exportCollection } from '../exchange/export';
import { setConfirmationSettings } from '../settings';
import { addEntry } from './commands';
import { adminCorrectionProposals, confirmCorrection, listCatalogCorrections, listCorrectionProposals, rejectCorrectionProposal, retireItem, revertCatalogCorrection, reviewState } from './confirm';
import { CORRECTION_LIMITS, ownCorrections, proposeCorrection, withdrawCorrection } from './corrections';
import { searchCatalogAndOwn, searchOwnEntries } from './repo/list';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
const code = (body: string) => expect.objectContaining({ body: expect.objectContaining({ code: body }) });

/** Konten a (Admin), b, c und d; b, c, d mit einem Posten in demo-game, ohne Mindestalter und Mindestbestand. */
async function setup() {
  const d = await collectionDb(tmp(), cleanup);
  const now = new Date('2026-09-01T12:00:00Z');
  d.db.insert(user).values({ id: 'd', email: 'd@example.test', name: 'Synthetic d', emailVerified: true, role: 'user', country: 'DE', createdAt: now, updatedAt: now }).run();
  const dd: UserContext = { userId: 'd', role: 'user', db: d.db };
  await setConfirmationSettings(d.a, { confirmMinAgeDays: 0, confirmMinEntries: 0 });
  for (const ctx of [d.b, d.c, dd]) await addEntry(ctx, d.input);
  const item = () => d.db.select().from(catalogItem).where(eq(catalogItem.id, d.item.id)).get()!;
  return { ...d, d: dd, current: item };
}

test('acceptance 1: two other eligible accounts confirm a number; catalog, collection and search show it; the proposer does not count', async () => {
  const s = await setup();
  const { proposal } = await proposeCorrection(s.b, { itemId: s.item.id, field: 'number', value: ' 77 ', note: 'steht so auf der Karte' });
  expect(proposal).toMatchObject({ itemId: s.item.id, field: 'number', value: '77' });
    await expect(confirmCorrection(s.b, proposal.id)).rejects.toThrow(code('NOT_ELIGIBLE'));
  // Prüfende sehen Objekt, Feld, heutigen und vorgeschlagenen Wert und die Notiz, nie das Konto.
  const rows = await listCorrectionProposals(s.c);
  expect(rows).toEqual([expect.objectContaining({ id: proposal.id, itemId: s.item.id, field: 'number', current: 'TG29', value: '77', note: 'steht so auf der Karte' })]);
  expect(JSON.stringify(rows)).not.toContain('"b"');
  expect(await listCorrectionProposals(s.b)).toEqual([]);
  expect(await confirmCorrection(s.c, proposal.id)).toEqual({ outcome: 'recorded' });
  expect(s.current().number).toBe('TG29');
  expect(await confirmCorrection(s.d, proposal.id)).toEqual({ outcome: 'corrected' });
  expect(s.current()).toMatchObject({ number: '77', numberKey: '77' });
  expect(s.db.select().from(catalogCorrectionProposal).all()).toEqual([]);
  expect((await searchCatalogAndOwn(s.c, { gameId: 'demo-game', query: 'Demo', kind: 'card' })).map(h => h.number)).toEqual(['77']);
  expect((await searchOwnEntries(s.b, 'Demo')).map(h => h.number)).toEqual(['77']);
});

test('acceptance 2: the admin confirms alone, also an own proposal', async () => {
  const s = await setup();
  const own = await proposeCorrection(s.a, { itemId: s.item.id, field: 'nameEn', value: 'Admin Fix' });
  expect(await confirmCorrection(s.a, own.proposal.id)).toEqual({ outcome: 'corrected' });
  const other = await proposeCorrection(s.b, { itemId: s.item.id, field: 'rarity', value: 'Secret Rare' });
  expect(await confirmCorrection(s.a, other.proposal.id)).toEqual({ outcome: 'corrected' });
  expect(s.current()).toMatchObject({ nameEn: 'Admin Fix', rarity: 'Secret Rare' });
});

test('acceptance 4: an occupied number goes to the admin, who can only discard it', async () => {
  const s = await setup();
  s.db.insert(catalogItem).values({ ...s.current(), id: 'l_holder', number: '5', numberKey: '5', slug: 'demo-game/demo-set/5' }).run();
  const { proposal } = await proposeCorrection(s.b, { itemId: s.item.id, field: 'number', value: '5' });
  expect(await confirmCorrection(s.a, proposal.id)).toEqual({ outcome: 'needs-admin' });
  expect(s.current().number).toBe('TG29');
  expect(await listCorrectionProposals(s.c)).toEqual([]);
  expect(await adminCorrectionProposals(s.a)).toEqual([expect.objectContaining({ id: proposal.id, needsAdmin: true })]);
  await expect(adminCorrectionProposals(s.b)).rejects.toThrow();
  expect(await confirmCorrection(s.a, proposal.id)).toEqual({ outcome: 'needs-admin' });
  await expect(rejectCorrectionProposal(s.b, proposal.id)).rejects.toThrow();
  await rejectCorrectionProposal(s.a, proposal.id);
  expect(s.db.select().from(catalogCorrectionProposal).all()).toEqual([]);
});

test('acceptance 5: reverting restores source value and origin at once, also after a replacing correction; occupied number and used variant stay', async () => {
  const s = await setup(); const before = s.current();
  for (const value of ['Fix One', 'Fix Two']) { const { proposal } = await proposeCorrection(s.b, { itemId: s.item.id, field: 'nameEn', value }); await confirmCorrection(s.a, proposal.id); }
  expect(s.current().nameEn).toBe('Fix Two');
  expect((await listCatalogCorrections(s.a)).rows).toEqual([expect.objectContaining({ itemId: s.item.id, field: 'nameEn', value: 'Fix Two', sourceValue: before.nameEn })]);
  await expect(revertCatalogCorrection(s.b, s.item.id, 'nameEn')).rejects.toThrow();
  await revertCatalogCorrection(s.a, s.item.id, 'nameEn');
  expect(s.current()).toMatchObject({ nameEn: before.nameEn, nameSearch: before.nameSearch, fieldOrigin: before.fieldOrigin });
  // Nummer: die Quellnummer trägt inzwischen eine andere Karte.
  const number = await proposeCorrection(s.b, { itemId: s.item.id, field: 'number', value: '8' }); await confirmCorrection(s.a, number.proposal.id);
  s.db.insert(catalogItem).values({ ...before, id: 'l_holder', slug: 'demo-game/demo-set/TG29-b' }).run();
  await expect(revertCatalogCorrection(s.a, s.item.id, 'number')).rejects.toThrow(code('NUMBER_TAKEN'));
  expect(s.current().number).toBe('8');
  // Variante: ein Wunsch nutzt die ergänzte Variante.
  const variant = await proposeCorrection(s.b, { itemId: s.item.id, field: 'variant:reverse', value: 'true' }); await confirmCorrection(s.a, variant.proposal.id);
  s.db.insert(wishlistItem).values({ id: 'wish-reverse', userId: 'c', itemId: s.item.id, variant: 'reverse', createdAt: 'now' }).run();
  await expect(revertCatalogCorrection(s.a, s.item.id, 'variant:reverse')).rejects.toThrow(code('VARIANT_IN_USE'));
  expect(s.db.select().from(catalogCorrection).all().map(c => c.field).sort()).toEqual(['number', 'variant:reverse']);
});

test('acceptance 6: limits per hour and open proposals, unchanged and invalid values', async () => {
  const s = await setup();
  await expect(proposeCorrection(s.b, { itemId: s.item.id, field: 'number', value: 'TG29' })).rejects.toThrow(code('CORRECTION_UNCHANGED'));
  await expect(proposeCorrection(s.b, { itemId: s.item.id, field: 'number', value: '   ' })).rejects.toThrow(code('CORRECTION_INVALID'));
  await expect(proposeCorrection(s.b, { itemId: s.item.id, field: 'nameEn', value: 'x'.repeat(201) })).rejects.toThrow(code('CORRECTION_INVALID'));
  await expect(proposeCorrection(s.b, { itemId: s.item.id, field: 'rarity', value: 'x'.repeat(61) })).rejects.toThrow(code('CORRECTION_INVALID'));
  await expect(proposeCorrection(s.b, { itemId: s.item.id, field: 'variant:plain', value: 'true' })).rejects.toThrow(code('CORRECTION_INVALID'));
  await expect(proposeCorrection(s.b, { itemId: s.item.id, field: 'variant:unknown', value: 'true' })).rejects.toThrow(code('CORRECTION_INVALID'));
  await expect(proposeCorrection(s.b, { itemId: 'sealed-item', field: 'number', value: '1' })).rejects.toThrow(code('CORRECTION_INVALID'));
  await expect(proposeCorrection(s.b, { itemId: s.item.id, field: 'nameEn', value: 'Ok', note: 'n'.repeat(501) })).rejects.toThrow(code('CORRECTION_INVALID'));
  for (let n = 0; n < CORRECTION_LIMITS.perHour; n++) await proposeCorrection(s.b, { itemId: s.item.id, field: 'nameEn', value: `Name ${n}` });
  await expect(proposeCorrection(s.b, { itemId: s.item.id, field: 'nameEn', value: 'One more' })).rejects.toThrow(code('RATE_LIMITED'));
  // 201. offener Vorschlag: Fehler mit Meldung in beiden Sprachen (Sammeltest in action.test.ts).
  s.db.insert(catalogCorrectionProposal).values(Array.from({ length: CORRECTION_LIMITS.open }, (_, n) => ({ id: `open-${n}`, userId: 'c', itemId: s.item.id, field: `variant:x${n}`, value: 'true', createdAt: 'now' }))).run();
  await expect(proposeCorrection(s.c, { itemId: s.item.id, field: 'nameEn', value: 'Too many' })).rejects.toThrow(code('CORRECTION_LIMIT'));
});

test('acceptance 7: deleting the account removes open proposals, confirmed corrections stay; export carries no proposals', async () => {
  const s = await setup();
  const kept = await proposeCorrection(s.b, { itemId: s.item.id, field: 'nameEn', value: 'Kept Fix' }); await confirmCorrection(s.a, kept.proposal.id);
  await proposeCorrection(s.b, { itemId: s.item.id, field: 'rarity', value: 'Open Rare' });
  const doc = JSON.stringify(await exportCollection(s.b));
  expect(doc).not.toContain('Open Rare');
  // Löschen über das Register wie beim Konto löschen (`deleteAccount` braucht die laufende App für die Fotodateien).
  s.db.$client.transaction(() => deleteUserRows(s.db, 'b')).immediate();
  expect(s.db.select().from(catalogCorrectionProposal).all()).toEqual([]);
  expect(s.current().nameEn).toBe('Kept Fix');
  expect(s.db.select().from(catalogCorrection).all()).toHaveLength(1);
});

test('acceptance 18: a replaced proposal gets a new ID and confirmations of the old one do not count', async () => {
  const s = await setup();
  const first = await proposeCorrection(s.b, { itemId: s.item.id, field: 'nameEn', value: 'First' });
  expect(await confirmCorrection(s.c, first.proposal.id)).toEqual({ outcome: 'recorded' });
  const second = await proposeCorrection(s.b, { itemId: s.item.id, field: 'nameEn', value: 'Second' });
  expect(second.proposal.id).not.toBe(first.proposal.id);
  expect(s.db.select().from(catalogCorrectionProposal).all().map(p => p.id)).toEqual([second.proposal.id]);
  expect(await confirmCorrection(s.d, second.proposal.id)).toEqual({ outcome: 'recorded' });
  expect(s.current().nameEn).toBe('Demo Card');
  expect(await confirmCorrection(s.c, second.proposal.id)).toEqual({ outcome: 'corrected' });
  expect(s.current().nameEn).toBe('Second');
});

test('competing proposals: each confirmation counts for one; the first with two wins and the others close', async () => {
  const s = await setup();
  const x = await proposeCorrection(s.b, { itemId: s.item.id, field: 'rarity', value: 'X' });
  const y = await proposeCorrection(s.c, { itemId: s.item.id, field: 'rarity', value: 'Y' });
  expect(await confirmCorrection(s.d, x.proposal.id)).toEqual({ outcome: 'recorded' });
  // d wechselt zu Y: die Bestätigung für X zählt nicht mehr.
  expect(await confirmCorrection(s.d, y.proposal.id)).toEqual({ outcome: 'recorded' });
  expect(s.db.select().from(catalogConfirmation).where(and(eq(catalogConfirmation.subjectId, x.proposal.id), eq(catalogConfirmation.userId, 'd'))).get()?.revokedAt).not.toBeNull();
  expect(await confirmCorrection(s.b, y.proposal.id)).toEqual({ outcome: 'corrected' });
  expect(s.current().rarity).toBe('Y');
  expect(s.db.select().from(catalogCorrectionProposal).all()).toEqual([]);
});

test('own proposals show at the catalog line and can be withdrawn; review counts open proposals; retiring closes them', async () => {
  const s = await setup();
  const { proposal } = await proposeCorrection(s.b, { itemId: s.item.id, field: 'nameDe', value: '' });
  expect(await ownCorrections(s.b, [s.item.id, 'sealed-item'])).toEqual(new Map([[s.item.id, [{ id: proposal.id, field: 'nameDe', value: '' }]]]));
  expect(await ownCorrections(s.c, [s.item.id])).toEqual(new Map());
  expect((await reviewState(s.c)).open).toBe(1);
  expect((await reviewState(s.b)).open).toBe(0);
  await expect(withdrawCorrection(s.c, proposal.id)).rejects.toThrow(code('NOT_FOUND'));
  await withdrawCorrection(s.b, proposal.id);
  expect(s.db.select().from(catalogCorrectionProposal).all()).toEqual([]);
  await proposeCorrection(s.b, { itemId: s.item.id, field: 'nameDe', value: 'Neu' });
  await retireItem(s.a, s.item.id);
  expect(s.db.select().from(catalogCorrectionProposal).all()).toEqual([]);
  await expect(proposeCorrection(s.b, { itemId: s.item.id, field: 'nameDe', value: 'Neu' })).rejects.toThrow(code('NOT_FOUND'));
});
