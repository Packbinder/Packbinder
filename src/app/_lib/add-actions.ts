'use server';
import { findCard, getItem, getSet, listSets } from '@/core/catalog/read';
import { addEntry } from '@/core/collection/commands';
import { confirm, confirmPhotoRelease } from '@/core/collection/confirm';
import { createOwnProduct, listOwnProducts } from '@/core/collection/products';
import { searchCatalogAndOwn } from '@/core/collection/repo/list';
import { learnFromProductUrl } from '@/core/collection/url-learning';
import type { Locale } from '@/i18n/routing';
import { userAction } from './action';
import { entryInputFrom } from './add-view';
import { gameOf, pick, pickName } from './collection-data';
import { catalogImagePaths } from '@/core/images/catalog';
import { getRuntime } from '@/core/runtime';

// Schreiben und Nachschlagen unter „Eintragen“ (Plan M5, B2a und B3): nur über Kern-Kommandos, Katalog-Leser und den
// Action-Wrapper. Gelesen werden nur Instanzdaten (Katalog) und die eigenen Produkte des Kontos.

const text = (value: unknown, max = 200) => (typeof value === 'string' ? value.slice(0, max) : '');
const lang = (value: unknown): Locale => (value === 'de' ? 'de' : 'en');

/** Fotofreigabe bestätigen (Spec Bilder B1d (1)); der Kern prüft Regel, Spiel, Konto des Antrags und Stundengrenze. */
export const confirmPhotoReleaseAction = userAction(async (ctx, id: string) => confirmPhotoRelease(ctx, text(id)));

/** Bestätigen (Spec §6); der Kern prüft Berechtigung, Eigentümer und Stundengrenze. */
export const confirmAction = userAction(async (ctx, subject: { kind: 'own_product' | 'candidate'; id: string }) =>
  confirm(ctx, { kind: subject?.kind === 'candidate' ? 'candidate' : 'own_product', id: text(subject?.id) }));

// `image`: kleines Katalogbild neben dem Treffer oder `null` (Platzhalter, Spec Bilder B3).
export type CardPreview = { image?: string | null; itemId: string; name: string; setName: string; setCode: string; number: string; rarity: string | null; variants: { id: string; label: string }[]; languages: string[] };
export type AddHit = { image?: string | null; id: string; own: boolean; name: string; category: string | null; set: string | null; languages: string[] };

/** Sets eines eingeschalteten Spiels für die Auswahl (Code und Name). */
export const listSetsAction = userAction(async (_ctx, gameId: string, locale: Locale) =>
  (await listSets(text(gameId))).map(s => ({ code: s.code, name: lang(locale) === 'de' ? s.nameDe ?? s.nameEn : s.nameEn })));

/** Vorschau einer Karte über Set und Nummer (Spec §8.3); null, wenn es sie im Katalog nicht gibt. */
export const lookupCardAction = userAction(async (_ctx, gameId: string, setCode: string, number: string, locale: Locale): Promise<CardPreview | null> => {
  const game = gameOf(text(gameId)); const code = text(setCode, 40).trim(); const no = text(number, 40).trim();
  if (!game || !code || !no) return null;
  const item = await findCard(game.id, code, no); if (!item) return null;
  const set = item.setId ? await getSet(item.setId) : null;
  const l = lang(locale);
  return { image: catalogImagePaths(getRuntime().db, [{ id: item.id }], 'small').src.get(item.id) ?? null, itemId: item.id, name: pickName({ en: item.nameEn, de: item.nameDe }, l), setName: set ? pickName({ en: set.nameEn, de: set.nameDe }, l) : '', setCode: set?.code ?? code,
    number: item.number ?? no, rarity: item.rarity, languages: item.languages?.length ? item.languages : game.languages,
    variants: (item.variants ?? []).map(id => ({ id, label: pick(game.variants.find(v => v.id === id)?.names ?? { de: id, en: id }, l) })) };
});

/** Posten anlegen; bei gleichen Merkmalen ohne `merge` nur die Rückfrage (Review Focus 1), nie ein doppelter Posten. */
export const addEntryAction = userAction(async (ctx, form: FormData, merge: boolean) => {
  const result = await addEntry(ctx, entryInputFrom(form), { merge: merge === true, ordered: form.get('ordered') === 'true' });
  return 'duplicateOf' in result ? { duplicate: { quantity: result.duplicateOf.quantity } } : { saved: { quantity: result.entry.quantity } };
});

const hitOfItem = (item: NonNullable<Awaited<ReturnType<typeof getItem>>>, locale: Locale, set: string | null): AddHit =>
  ({ image: catalogImagePaths(getRuntime().db, [{ id: item.id }], 'small').src.get(item.id) ?? null, id: item.id, own: false, name: pickName({ en: item.nameEn, de: item.nameDe }, locale), category: item.category, set, languages: item.languages?.length ? item.languages : gameOf(item.gameId)?.languages ?? [] });

/** Sealed-Suche über Katalog und eigene Produkte (B1). */
export const searchSealedAction = userAction(async (ctx, gameId: string, query: string, locale: Locale): Promise<AddHit[]> => {
  const l = lang(locale); const game = gameOf(text(gameId));
  const hits = await searchCatalogAndOwn(ctx, { gameId: text(gameId), query: text(query, 100), kind: 'sealed' });
  const images = catalogImagePaths(getRuntime().db, hits.filter(h => !h.own).map(h => ({ id: h.id })), 'small').src;
  return hits.map(hit => ({ image: hit.own ? null : images.get(hit.id) ?? null,
    id: hit.id, own: hit.own, name: pickName(hit.name, l), category: hit.category, set: hit.set ? hit.set.code : null,
    languages: hit.languages?.length ? hit.languages : game?.languages ?? [] }));
});

/** Fehlendes Produkt selbst anlegen (Spec §6): gilt sofort in der eigenen Sammlung; gleichnamige Katalog-Produkte als Hinweis. */
export const createProductAction = userAction(async (ctx, form: FormData) => {
  const { ownProduct, similar } = await createOwnProduct(ctx, { gameId: text(form.get('gameId')), kind: 'sealed', name: text(form.get('name'), 200),
    category: text(form.get('category')), languages: [text(form.get('language'))] });
  return { hit: { id: ownProduct.id, own: true, name: ownProduct.name, category: ownProduct.category, set: null, languages: ownProduct.languages } satisfies AddHit, similar: similar.length };
});

/** Aus dem Link zur Produktseite lernen (Spec §6), ohne die Seite abzurufen. */
export const learnUrlAction = userAction(async (ctx, url: string, locale: Locale) => {
  const result = await learnFromProductUrl(ctx, text(url, 600));
  if (result.result === 'catalog') {
    const item = await getItem(result.itemId);
    if (item) return { outcome: 'catalog' as const, hit: hitOfItem(item, lang(locale), item.setId ? (await getSet(item.setId))?.code ?? null : null) };
    return { outcome: 'open' as const, hit: null };
  }
  const own = (await listOwnProducts(ctx)).find(p => p.id === result.ownProductId);
  const hit: AddHit | null = own ? { id: own.id, own: true, name: own.name, category: own.category, set: null, languages: own.languages } : null;
  return { outcome: result.evidence === 'unique' ? 'unique' as const : 'open' as const, hit };
});
