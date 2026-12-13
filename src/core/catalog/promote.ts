import { and, eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import { catalogItem, catalogPriceKey, catalogSet, catalogSourceKey } from '../db/schema/catalog';
import { gameManifest } from '../collection/rules';
import { canRepointOwnProduct, ownProductForPromotion, repointEntries, setOwnProductState } from '../userdata/instance/collection';
import { OWN_ORIGIN } from './fields';
import { newLocalId, numberKey } from './ids';
import { normalizeSearch } from './records';
export type PromoteOutcome = { outcome: 'promoted' | 'merged'; itemId: string } | { outcome: 'needs-admin'; reason: string };
// Caller owns the synchronous transaction; this branch accepts our own provenance without a primary source key.
export function promoteOwnProduct(tx: Db, ownProductId: string): PromoteOutcome {
  const own = ownProductForPromotion(tx, ownProductId); if (!own) return { outcome: 'needs-admin', reason: 'NOT_FOUND' };
  if (own.state !== 'private' && own.promotedItemId) return { outcome: own.state === 'merged' ? 'merged' : 'promoted', itemId: own.promotedItemId };
  // Zurückgehaltene Produkte (Spec Umzug §2.2) befördert niemand, bis der Eigentümer sie zur Prüfung gibt.
  if (own.reviewHeldAt) return { outcome: 'needs-admin', reason: 'REVIEW_HELD' };
  const manifest = gameManifest(own.gameId); const ref = own.sourceRef;
  const key = ref?.evidence === 'unique' && ref.externalId ? { source: ref.source, externalId: ref.externalId } : null;
  const existingKey = key ? tx.select().from(catalogSourceKey).where(and(eq(catalogSourceKey.source, key.source), eq(catalogSourceKey.externalId, key.externalId))).get() : undefined;
  if (own.kind === 'card') {
    const occupied = tx.select().from(catalogItem).where(and(eq(catalogItem.gameId, own.gameId), eq(catalogItem.setId, own.setId!), eq(catalogItem.numberKey, numberKey(own.number!)), eq(catalogItem.kind, 'card'))).get();
    if (occupied || existingKey) return { outcome: 'needs-admin', reason: 'IDENTITY_TAKEN' };
  } else if (existingKey) {
    if (!canRepointOwnProduct(tx, own.id, existingKey.itemId)) return { outcome: 'needs-admin', reason: 'KEY_CONFLICT' };
    repointEntries(tx, { ownProductId: own.id, ownerId: own.userId }, { itemId: existingKey.itemId });
    setOwnProductState(tx, own.id, 'merged', existingKey.itemId); return { outcome: 'merged', itemId: existingKey.itemId };
  }
  const id = newLocalId(); const now = new Date().toISOString();
  const set = own.setId ? tx.select().from(catalogSet).where(eq(catalogSet.id, own.setId)).get() : undefined;
  const slugPart = own.kind === 'card' ? numberKey(own.number!) : normalizeSearch(own.name).replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'product';
  const content = { nameEn: own.name, category: own.category, languages: own.languages, variants: own.variants, editionNote: own.editionNote,
    releaseDate: own.releaseDate, setKey: own.setId, number: own.number, rarity: own.rarity };
  const fieldOrigin = Object.fromEntries(Object.entries(content).filter(([, value]) => value != null).map(([field]) => [field, OWN_ORIGIN]));
  if (key) { fieldOrigin.keys = OWN_ORIGIN; fieldOrigin.priceKeys = OWN_ORIGIN; }
  tx.insert(catalogItem).values({ id, gameId: own.gameId, kind: own.kind, setId: own.setId, number: own.number,
    numberKey: own.kind === 'card' ? numberKey(own.number!) : null, slug: `${own.gameId}/${set?.code ?? 'products'}/${slugPart}`,
    nameEn: own.name, nameSearch: normalizeSearch(own.name), rarity: own.rarity, variants: own.variants, category: own.category,
    languages: own.languages, editionNote: own.editionNote, releaseDate: own.releaseDate, fieldOrigin, createdAt: now, updatedAt: now }).run();
  if (key) {
    tx.insert(catalogSourceKey).values({ itemId: id, ...key }).run();
    for (const variant of own.kind === 'card' ? own.variants : ['']) {
      for (const rule of (own.kind === 'card' ? manifest.priceKeys[variant] ?? [] : manifest.sealedPriceKeys).filter(rule => rule.source === key.source))
        tx.insert(catalogPriceKey).values({ itemId: id, variant, ...key, field: rule.field }).run();
    }
  }
  repointEntries(tx, { ownProductId: own.id, ownerId: own.userId }, { itemId: id }); setOwnProductState(tx, own.id, 'public', id);
  return { outcome: 'promoted', itemId: id };
}
