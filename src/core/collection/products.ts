import { and, eq } from 'drizzle-orm';
import type { UserContext } from '../auth/types';
import type { SourceRef } from '../db/schema/collection';
import { catalogGame, catalogItem, catalogSet } from '../db/schema/catalog';
import { numberKey, resolveCatalogIdSync } from '../catalog/ids';
import { collectionTransaction } from './commands';
import { collectionConfig, fail, gameManifest, validCategory, validDate, validName, validUrl } from './rules';
import { takeRate } from './repo/store';
import { insertOwnProduct, ownProducts, releaseHeldOwnProduct, similarCatalogItems } from './repo/products';
export type OwnProductInput = { gameId: string; kind: 'card' | 'sealed'; name: string; languages: string[]; category?: string | null;
  setId?: string | null; number?: string | null; variants?: string[]; rarity?: string | null; editionNote?: string | null; releaseDate?: string | null; sourceRef?: SourceRef | null };
export async function createOwnProduct(ctx: UserContext, input: OwnProductInput) {
  const name = validName(input.name, 120); const manifest = gameManifest(input.gameId);
  if (!['card', 'sealed'].includes(input.kind) || (input.kind === 'card' && manifest.kind !== 'full')) fail('INVALID_CATEGORY');
  if (!Array.isArray(input.languages) || !input.languages.length || input.languages.some(l => !manifest.languages.includes(l))) fail('INVALID_LANGUAGE');
  if (input.kind === 'sealed') validCategory(input.category);
  const variants = input.variants ?? [];
  if (!Array.isArray(variants) || (input.kind === 'card' && !variants.length) || (input.kind === 'sealed' && variants.length) || variants.some(v => !manifest.variants.some(known => known.id === v))) fail('INVALID_VARIANT');
  if (input.kind === 'card' && (!input.setId || typeof input.number !== 'string' || !numberKey(input.number) || input.number.length > 120)) fail('NOT_FOUND');
  for (const value of [input.editionNote, input.rarity]) if (value != null && (typeof value !== 'string' || value.length > 500)) fail('INVALID_NOTE');
  validDate(input.releaseDate, new Date(), false);
  const ref = input.sourceRef;
  if (ref) {
    if (!Object.hasOwn(manifest.sources, ref.source) || !['none', 'ambiguous', 'unique'].includes(ref.evidence)) fail('INVALID_URL');
    if (ref.url !== undefined) validUrl(ref.url);
  }
  return collectionTransaction(ctx, scoped => {
    const db = scoped.db!;
    if (!db.select().from(catalogGame).where(eq(catalogGame.id, input.gameId)).get()?.enabled) fail('UNKNOWN_GAME');
    let setId: string | null = null;
    if (input.setId) {
      setId = resolveCatalogIdSync(db, input.setId, 'set');
      if (!setId || db.select().from(catalogSet).where(eq(catalogSet.id, setId)).get()?.gameId !== input.gameId) fail('NOT_FOUND');
    }
    if (input.kind === 'card') {
      const existing = db.select({ id: catalogItem.id }).from(catalogItem).where(and(eq(catalogItem.gameId, input.gameId), eq(catalogItem.kind, 'card'), eq(catalogItem.setId, setId!), eq(catalogItem.numberKey, numberKey(input.number!)))).get();
      if (existing) fail('IDENTITY_TAKEN', { itemId: existing.id });
    }
    // #101: Erst die Stundengrenze, dann die Suche; sonst fiele die Arbeit auch bei ausgeschöpfter Grenze an.
    takeRate(scoped, 'product', collectionConfig().productLimitPerHour);
    const similar = similarCatalogItems(scoped, input.gameId, name);
    const ownProduct = insertOwnProduct(scoped, { gameId: input.gameId, kind: input.kind, name, category: input.kind === 'sealed' ? input.category! : null,
      languages: [...new Set(input.languages)], setId, number: input.kind === 'card' ? input.number!.trim() : null, variants: [...new Set(variants)],
      rarity: input.rarity ?? null, editionNote: input.editionNote ?? null, releaseDate: input.releaseDate ?? null,
      // Only server-verified evidence may grant keys; outside input never grants 'unique'.
      sourceRef: ref ? { source: ref.source, evidence: ref.evidence === 'ambiguous' ? 'ambiguous' : 'none', ...(ref.url ? { url: ref.url } : {}) } : null });
    return { ownProduct, similar };
  });
}
export async function listOwnProducts(ctx: UserContext) { return ownProducts(ctx); }
/** „Zur Prüfung geben“ (Spec Umzug §2.2): nur der Eigentümer hebt die Zurückhaltung eines importierten Produkts auf. */
export async function releaseOwnProduct(ctx: UserContext, id: string): Promise<void> {
  collectionTransaction(ctx, scoped => { if (!releaseHeldOwnProduct(scoped, id)) fail('NOT_FOUND'); });
}
