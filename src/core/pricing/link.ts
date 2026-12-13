import { and, eq } from 'drizzle-orm';
import type { UserContext } from '../auth/types';
import { collectionTransaction } from '../collection/commands';
import { gameManifest } from '../collection/rules';
import { catalogGame } from '../db/schema/catalog';
import { catalogLink } from '../db/schema/collection';
import { sourceModules } from '../modules/sources';
import { wishLinkDetails } from '../collection/repo/wishlist';
import { linkDetails } from './repo/values';
import { sourceEnabled } from '../settings';
type LinkDetails = { itemId: string | null; name: string; gameId: string; country: string; language: string; condition: string };
function linkFor(scoped: UserContext, details: LinkDetails, sourceId?: string): string | null {
  if (!scoped.db!.select().from(catalogGame).where(and(eq(catalogGame.id, details.gameId), eq(catalogGame.enabled, true))).get()) return null;
  const manifest = gameManifest(details.gameId);
  // Nur eingeschaltete Quellen bekommen einen Angebots-Link (#25).
  const source = sourceModules().find(s => Object.hasOwn(manifest.sources, s.id) && s.productLink && (!sourceId || s.id === sourceId) && sourceEnabled(scoped.db!, s.id, s)); if (!source) return null;
  const config = manifest.sources[source.id];
  const path = details.itemId ? scoped.db!.select().from(catalogLink).where(and(eq(catalogLink.itemId, details.itemId), eq(catalogLink.source, source.id))).get()?.path : undefined;
  return source.productLink!({ path, name: details.name, gameKey: typeof config.urlGame === 'string' ? config.urlGame : manifest.id, country: details.country, language: details.language, minCondition: details.condition });
}
function productLinkSync(scoped: UserContext, entryId: string, sourceId?: string): string | null | undefined {
  const details = linkDetails(scoped, entryId);
  return details ? linkFor(scoped, details, sourceId) : undefined;
}
/** Angebots-Links der Wunschliste (Spec Wunschliste §1) wie im Bestand; ohne gewählte Sprache und ohne Mindestzustand. */
export async function wishProductLinks(ctx: UserContext, wishIds: string[]): Promise<Record<string, string | null>> {
  return collectionTransaction(ctx, scoped => {
    const links: Record<string, string | null> = {};
    for (const id of new Set(wishIds.slice(0, 200))) {
      const details = wishLinkDetails(scoped, id);
      if (details) links[id] = linkFor(scoped, { ...details, language: details.language ?? '', condition: '' });
    }
    return links;
  });
}
/** Links für viele Posten auf einmal (Plan M5, B1); unbekannte oder fremde IDs fehlen im Ergebnis. */
export async function entryProductLinks(ctx: UserContext, entryIds: string[], sourceId?: string): Promise<Record<string, string | null>> {
  return collectionTransaction(ctx, scoped => {
    const links: Record<string, string | null> = {};
    for (const id of new Set(entryIds.slice(0, 200))) { const link = productLinkSync(scoped, id, sourceId); if (link !== undefined) links[id] = link; }
    return links;
  });
}
