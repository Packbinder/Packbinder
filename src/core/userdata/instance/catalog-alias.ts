import { and, asc, eq, isNull } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { catalogAlias, catalogCandidate, catalogCorrection, catalogItem, catalogPackageConflict, catalogPriceKey, catalogSharedPhoto, catalogSourceKey } from '../../db/schema/catalog';
import { catalogCorrectionProposal, catalogLink, collectionEntry, importPending, ownProduct, photoRelease, wishlistItem } from '../../db/schema/collection';
import { applyCorrections, correctable, correctionsOf, numberTaken, variantOf } from '../../catalog/corrections';
import { sourceModules } from '../../modules/sources';
import { canonicalHash } from '../../catalog/records';
import type { PackageAlias } from '../../catalog/package-alias';

// Called inside one immediate transaction per alias, by import and builder alike.
export function applyCatalogAlias(tx: Db, gameId: string, version: string, alias: PackageAlias): boolean {
  const { oldId, newId } = alias;
  const existing = tx.select().from(catalogAlias).where(eq(catalogAlias.oldId, oldId)).get();
  if (existing?.newId === newId) return true;
  const old = tx.select().from(catalogItem).where(eq(catalogItem.id, oldId)).get();
  const next = tx.select().from(catalogItem).where(eq(catalogItem.id, newId)).get();
  const fail = (reason: string) => {
    const now = new Date().toISOString(); const id = canonicalHash({ gameId, oldId, newId, reason });
    tx.insert(catalogPackageConflict).values({ id, gameId, packageId: oldId, reason, detail: alias, version, firstSeen: now, lastSeen: now })
      .onConflictDoUpdate({ target: catalogPackageConflict.id, set: { lastSeen: now, version, resolvedAt: null } }).run(); return false;
  };
  if (existing || !next || next.gameId !== gameId || next.status !== 'active' || old && (old.gameId !== gameId || old.kind !== next.kind)) return fail('alias-target');
  // Wirksame Zielvarianten (Spec Katalog korrigieren §4): Varianten des Ziels plus alle Ergänzungen von Ziel und altem Objekt.
  const oldCorrections = correctionsOf(tx, oldId); const nextCorrections = correctionsOf(tx, newId);
  const variants = [...new Set([...next.variants ?? [], ...[...oldCorrections, ...nextCorrections].flatMap(c => variantOf(c.field) ?? [])])];
  if (next.kind === 'card' && tx.select({ variant: collectionEntry.variant }).from(collectionEntry).where(eq(collectionEntry.itemId, oldId)).all().some(e => !e.variant || !variants.includes(e.variant))) return fail('alias-variant');
  const oldKeys = tx.select().from(catalogSourceKey).where(eq(catalogSourceKey.itemId, oldId)).all();
  const newKeys = tx.select().from(catalogSourceKey).where(eq(catalogSourceKey.itemId, newId)).all();
  if (oldKeys.some(k => sourceModules().some(s => s.id === k.source && s.keys === 'one') && newKeys.some(n => n.source === k.source))) return fail('alias-key');
  // All conflict checks precede the first data mutation; a conflict changes only its log.
  // Alias: dasselbe Objekt unter neuer ID, der Besitzbeginn (owned_since) bleibt.
  tx.update(collectionEntry).set({ itemId: newId }).where(eq(collectionEntry.itemId, oldId)).run();
  const prices = tx.select().from(catalogPriceKey).where(eq(catalogPriceKey.itemId, oldId)).all();
  for (const p of prices) tx.insert(catalogPriceKey).values({ ...p, itemId: newId }).onConflictDoNothing().run();
  tx.delete(catalogPriceKey).where(eq(catalogPriceKey.itemId, oldId)).run();
  tx.update(catalogSourceKey).set({ itemId: newId }).where(eq(catalogSourceKey.itemId, oldId)).run();
  for (const link of tx.select().from(catalogLink).where(eq(catalogLink.itemId, oldId)).all()) tx.insert(catalogLink).values({ ...link, itemId: newId }).onConflictDoNothing().run();
  tx.delete(catalogLink).where(eq(catalogLink.itemId, oldId)).run();
  tx.update(ownProduct).set({ promotedItemId: newId }).where(eq(ownProduct.promotedItemId, oldId)).run();
  // Liste „Zu klären“: das schon gefundene Objekt folgt dem Alias (Nachtrag Abgleich §2); Zuordnen prüft die Merkmale ohnehin neu.
  tx.update(importPending).set({ itemId: newId }).where(eq(importPending.itemId, oldId)).run();
  tx.update(catalogCandidate).set({ itemId: newId }).where(eq(catalogCandidate.itemId, oldId)).run();
  // Fotos (Spec Bilder B1d (1)): ein freigegebenes Foto folgt, wenn das Ziel keines hat; offene Anträge folgen, ein doppelter Antrag
  // desselben Kontos fällt weg. Verwaiste Dateien räumt das nächste Aufräumen von `images/shared/`.
  const shared = tx.select().from(catalogSharedPhoto).where(eq(catalogSharedPhoto.itemId, oldId)).get();
  if (shared && !tx.select().from(catalogSharedPhoto).where(eq(catalogSharedPhoto.itemId, newId)).get()) tx.insert(catalogSharedPhoto).values({ ...shared, itemId: newId }).run();
  tx.delete(catalogSharedPhoto).where(eq(catalogSharedPhoto.itemId, oldId)).run();
  for (const release of tx.select().from(photoRelease).where(eq(photoRelease.itemId, oldId)).all()) {
    if (tx.select().from(photoRelease).where(and(eq(photoRelease.userId, release.userId), eq(photoRelease.itemId, newId))).get()) tx.delete(photoRelease).where(eq(photoRelease.id, release.id)).run();
    else tx.update(photoRelease).set({ itemId: newId }).where(eq(photoRelease.id, release.id)).run();
  }
  for (const proposal of tx.select().from(catalogCorrectionProposal).where(eq(catalogCorrectionProposal.itemId, oldId)).all()) {
    if (tx.select().from(catalogCorrectionProposal).where(and(eq(catalogCorrectionProposal.userId, proposal.userId), eq(catalogCorrectionProposal.itemId, newId), eq(catalogCorrectionProposal.field, proposal.field))).get())
      tx.delete(catalogCorrectionProposal).where(eq(catalogCorrectionProposal.id, proposal.id)).run();
    else tx.update(catalogCorrectionProposal).set({ itemId: newId }).where(eq(catalogCorrectionProposal.id, proposal.id)).run();
  }
  moveWishes(tx, oldId, { ...next, variants: next.kind === 'card' ? variants : next.variants });
  moveCorrections(tx, oldCorrections, nextCorrections, next);
  tx.update(catalogAlias).set({ newId }).where(eq(catalogAlias.newId, oldId)).run();
  tx.insert(catalogAlias).values(alias).run();
  tx.update(catalogItem).set({ status: 'retired' }).where(eq(catalogItem.id, oldId)).run();
  tx.update(catalogPackageConflict).set({ resolvedAt: new Date().toISOString() }).where(and(eq(catalogPackageConflict.gameId, gameId), eq(catalogPackageConflict.packageId, oldId))).run();
  // Erst nach dem Stilllegen des alten Objekts: eine dann belegte Nummer verwirft die übernommene Nummernkorrektur und steht im Protokoll.
  const number = correctionsOf(tx, newId).find(c => c.field === 'number');
  if (number && number.value !== (next.number ?? '') && numberTaken(tx, next, number.value)) {
    tx.delete(catalogCorrection).where(and(eq(catalogCorrection.itemId, newId), eq(catalogCorrection.field, 'number'))).run();
    const now = new Date().toISOString(); const reason = 'alias-correction-number';
    tx.insert(catalogPackageConflict).values({ id: canonicalHash({ gameId, oldId, newId, reason }), gameId, packageId: oldId, reason, detail: { ...alias, field: 'number', value: number.value }, version, firstSeen: now, lastSeen: now })
      .onConflictDoUpdate({ target: catalogPackageConflict.id, set: { lastSeen: now, version, resolvedAt: null } }).run();
  }
  applyCorrections(tx, newId);
  return true;
}
// Wunschliste (Spec Wunschliste §1): Wünsche folgen dem Ziel, älteste zuerst, damit bei einer Dublette der ältere bleibt.
// Merkmale, die das Ziel nicht kennt, werden „egal“: Ein Wunsch blockiert nie einen Alias.
function moveWishes(tx: Db, oldId: string, next: typeof catalogItem.$inferSelect): void {
  const fit = (value: string | null, known: string[] | null) => (value !== null && known?.length && !known.includes(value) ? null : value);
  const moved = tx.select().from(wishlistItem).where(eq(wishlistItem.itemId, oldId)).orderBy(asc(wishlistItem.createdAt), asc(wishlistItem.id)).all();
  for (const wish of moved) {
    const variant = next.kind === 'card' ? fit(wish.variant, next.variants) : null; const language = fit(wish.language, next.languages);
    const twin = tx.select().from(wishlistItem).where(and(eq(wishlistItem.userId, wish.userId), eq(wishlistItem.itemId, next.id),
      variant === null ? isNull(wishlistItem.variant) : eq(wishlistItem.variant, variant), language === null ? isNull(wishlistItem.language) : eq(wishlistItem.language, language))).get();
    if (!twin) tx.update(wishlistItem).set({ itemId: next.id, variant, language }).where(eq(wishlistItem.id, wish.id)).run();
    else if (wish.createdAt < twin.createdAt) {
      tx.delete(wishlistItem).where(eq(wishlistItem.id, twin.id)).run();
      tx.update(wishlistItem).set({ itemId: next.id, variant, language }).where(eq(wishlistItem.id, wish.id)).run();
    } else tx.delete(wishlistItem).where(eq(wishlistItem.id, wish.id)).run();
  }
}
// Korrekturen ziehen ans Ziel, wo es für dasselbe Feld keine hat; ihre Quellbasis ist dann der unkorrigierte Wert des Ziels. Ergänzte Varianten,
// die das Ziel schon selbst führt, fallen weg. Offene Vorschläge ziehen mit, ein doppelter desselben Kontos fällt weg (wie bei `photo_release`).
function moveCorrections(tx: Db, old: ReturnType<typeof correctionsOf>, existing: ReturnType<typeof correctionsOf>, next: typeof catalogItem.$inferSelect): void {
  for (const c of old) {
    if (existing.some(e => e.field === c.field) || !correctable(next.kind, c.field)) continue;
    const variant = variantOf(c.field);
    if (variant !== null && next.variants?.includes(variant)) continue;
    const basis = variant !== null ? { sourceValue: null, sourceOrigin: next.fieldOrigin.variants ?? null }
      : { sourceValue: (next as Record<string, unknown>)[c.field] as string | null ?? null, sourceOrigin: next.fieldOrigin[c.field] ?? null };
    tx.insert(catalogCorrection).values({ ...c, itemId: next.id, ...basis }).run();
  }
  if (old.length) tx.delete(catalogCorrection).where(eq(catalogCorrection.itemId, old[0].itemId)).run();
}
