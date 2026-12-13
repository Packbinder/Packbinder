import { and, eq } from 'drizzle-orm';
import type { UserContext } from '../auth/types';
import { fail } from '../collection/rules';
import type { Db } from '../db/client';
import { catalogGame, catalogItem, catalogPriceKey } from '../db/schema/catalog';
import { instanceMeta } from '../db/schema/meta';
import type { GameManifest } from '../modules/game-manifest';
import { gameModules } from '../modules/games';
import { gameSources, sourceModules } from '../modules/sources';
import type { KeepSeries } from '../db/prices/prune';
import { getRuntime } from '../runtime';
import { sourceEnabled } from '../settings';
import { allPriceKeys, ambiguousKeysOf, neededPriceKeys, type PriceKeyRules } from '../userdata/instance/pricing';
import { calendarDay } from './day';
import { priceReferences, withReferences } from './references';
import { ownVariantSince } from './repo/values';
import type { ScopeEntry } from './store/import';
import { sourceCurrency, withPriceRead, type PriceHistory } from './store/read';

// Profile und Sichtbarkeit (Spec Preise §2). Das Profil der Instanz bestimmt, was gespeichert wird (Umfang des Imports) und was
// ein Konto sieht. Bei Hobby und Sammler sind Verlauf, seine Verfügbarkeit und Ausreißermarken nur für eigene (Objekt, Variante)
// sichtbar, und nur ab dem eigenen Besitz: fremdes Hinzufügen oder Löschen ändert die Antwort für ein Konto nicht.
export const PRICE_PROFILES = ['hobby', 'collector', 'pro'] as const;
export type PriceProfile = typeof PRICE_PROFILES[number];
const KEY = 'priceProfile';

/** Profil der Instanz; ohne Wahl Hobby (auch bestehende Instanzen nach dem Update, Entscheid Orchestrator). */
export function priceProfile(db: Db): PriceProfile {
  const value = db.select().from(instanceMeta).where(eq(instanceMeta.key, KEY)).get()?.value;
  return (PRICE_PROFILES as readonly string[]).includes(value ?? '') ? value as PriceProfile : 'hobby';
}
export function setPriceProfileSync(tx: Db, profile: PriceProfile): void {
  if (!(PRICE_PROFILES as readonly unknown[]).includes(profile)) fail('BAD_REQUEST');
  tx.insert(instanceMeta).values({ key: KEY, value: profile }).onConflictDoUpdate({ target: instanceMeta.key, set: { value: profile } }).run();
}
export const profileRank = (profile: PriceProfile) => PRICE_PROFILES.indexOf(profile);

/** Was ein Konto sieht: aktueller Preis und Verlauf nur für eigene (Objekt, Variante) oder überall. */
export function priceVisibility(profile: PriceProfile): { current: 'own' | 'all'; history: 'own' | 'all' } {
  return { current: profile === 'hobby' ? 'own' : 'all', history: profile === 'pro' ? 'all' : 'own' };
}

/**
 * Umfang eines Imports je Profil (Spec §2), ohne Referenzen: Hobby nur die Reihen, die ein Bestand der Instanz braucht (mit
 * Verlauf); Sammler dazu alle Reihen der aktiven Katalog-Objekte nur als aktueller Wert; Pro dazu alle aktiven mit Verlauf. Stromweise.
 */
export function* priceScope(db: Db, gameId: string, source: string, profile: PriceProfile = priceProfile(db)): Iterable<ScopeEntry> {
  const rules = priceKeyRules(source);
  // Was ein Bestand braucht, immer mit Verlauf, auch bei Pro (ausgemusterte Objekte mit Posten, Spec §2).
  for (const key of neededPriceKeys(db, gameId, source, rules)) yield { ...key, history: true };
  if (profile !== 'hobby') for (const key of allPriceKeys(db, gameId, source, rules)) yield { ...key, history: profile === 'pro' };
}
/** Regeln der Quelle für ihre Preis-Schlüssel (Vertrag `marketLanguages`, `exclusivePriceKeys`, Spec Preise §7.3). */
export function priceKeyRules(source: string): PriceKeyRules {
  const spec = sourceModules().find(s => s.id === source);
  return { ...(spec?.marketLanguages && { languages: spec.marketLanguages }), exclusive: spec?.exclusivePriceKeys ?? false };
}
/**
 * Was nach einem Wechsel auf `profile` bleibt, über alle Preisquellen des Spiels (Löschen außerhalb des Umfangs): Verlauf nur
 * für Reihen, die ein Bestand braucht; aktueller Wert bei Sammler für alle, bei Hobby für dieselben samt Referenzen. Pro: alles.
 */
export function keptSeries(db: Db, manifest: GameManifest, profile: PriceProfile): KeepSeries | null {
  if (profile === 'pro') return null;
  const keep: KeepSeries = { history: [], current: profile === 'collector' ? 'all' : [] };
  for (const source of gameSources(manifest)) {
    if (!source.priceGuide) continue;
    const needed = neededPriceKeys(db, manifest.id, source.id, priceKeyRules(source.id)).map(k => ({ ...k, history: true }));
    const series = (k: { externalId: string; field: string }) => ({ source: source.id, externalId: k.externalId, field: k.field, currency: source.currency ?? 'EUR' });
    keep.history.push(...needed.map(series));
    if (keep.current !== 'all') keep.current.push(...[...withReferences(needed, priceReferences(manifest, source.id))].map(series));
  }
  return keep;
}

/** Je Reihe: `sourceName` zur Anzeige, `okDays` = Tage mit erfolgreichem Abruf in den Zeiträumen (Linie nur dort, Spec §4.4). */
/** `currency`: Währung der Reihe (die der Quelle); Reihen verschiedener Währungen nie zusammen zeichnen oder addieren. */
export type ItemPriceHistory = { series: ({ source: string; sourceName: string; currency: string; externalId: string; field: string; rebuiltSince: string | null; okDays: string[] } & PriceHistory)[] };
/**
 * Verlauf einer (Objekt, Variante) für ein Konto (Graph, Plan T2.5), je Preisreihe der Manifest-Regeln eingeschalteter Quellen.
 * `null`, wenn das Konto ihn nicht sehen darf, auch ob es ihn gibt: bei Hobby und Sammler nur für eigene Kombinationen, und nur
 * ab dem ersten erfolgreichen Abruf nach dem eigenen Besitz (älteste eigene Anlage dieser Kombination). So hängt die Antwort nie
 * davon ab, ob ein anderes Konto die Kombination früher hatte. Bei Pro alles. Sealed mit Variante `null`.
 */
export function itemPriceHistory(ctx: UserContext, itemId: string, variant: string | null, opts: { now?: Date; timezone?: string } = {}): ItemPriceHistory | null {
  const db = ctx.db ?? getRuntime().db;
  const item = db.select({ gameId: catalogItem.gameId, kind: catalogItem.kind }).from(catalogItem)
    .innerJoin(catalogGame, and(eq(catalogGame.id, catalogItem.gameId), eq(catalogGame.enabled, true))).where(eq(catalogItem.id, itemId)).get();
  const manifest = item && gameModules().find(g => g.manifest.id === item.gameId)?.manifest;
  if (!item || !manifest) return null;
  const own = priceVisibility(priceProfile(db)).history === 'own';
  const since = own ? ownVariantSince(ctx, itemId, item.kind === 'card' ? variant : null) : null;
  if (own && since === null) return null;
  // Quellen mit Sprachregel (USD nur für Englisch, Spec §7.3): Besitzbeginn nur über eigene Posten in diesen Sprachen, sonst kein Verlauf.
  const sinceFor = (source: string) => { const languages = priceKeyRules(source).languages; return languages ? ownVariantSince(ctx, itemId, item.kind === 'card' ? variant : null, languages) : since; };
  const rules = item.kind === 'card' ? manifest.priceKeys[variant ?? ''] ?? [] : manifest.sealedPriceKeys;
  const keys = db.select().from(catalogPriceKey).where(and(eq(catalogPriceKey.itemId, itemId), eq(catalogPriceKey.variant, item.kind === 'card' ? variant ?? '' : ''))).all()
    .filter(k => rules.some(r => r.source === k.source && r.field === k.field) && sourceEnabled(db, k.source) && (!own || sinceFor(k.source) !== null))
    // Mehrdeutige Schlüssel (Quellen mit `exclusivePriceKeys`) haben keinen Verlauf, auch keinen gespeicherten (Spec §7.3).
    .filter(k => !priceKeyRules(k.source).exclusive || !ambiguousKeysOf(db, itemId, k.source).has(`${k.externalId}\t${k.field}`));
  const day = calendarDay(opts.now ?? new Date(), opts.timezone ?? process.env.TZ ?? 'Europe/Berlin');
  return withPriceRead(db, { day, maxAgeDays: 0 }, read => ({
    series: keys.map(k => {
      const key = { gameId: item.gameId, source: k.source, externalId: k.externalId, field: k.field };
      const history = own ? clipHistory(read.history(key), read.firstOkSince(key, sinceFor(k.source)!)) : read.history(key);
      const okDays = history.periods.flatMap(p => read.okDays(key, p.from, p.to));
      const sourceName = sourceModules().find(s => s.id === k.source)?.name ?? k.source;
      return { source: k.source, sourceName, currency: sourceCurrency(k.source), externalId: k.externalId, field: k.field, rebuiltSince: read.rebuiltSince(key), ...history, okDays };
    }),
  }));
}

/**
 * Verlauf am Posten (Spec §7.3): nur Reihen von Quellen, deren Sprachregel die Sprache des Postens zulässt; ein deutscher Posten zeigt
 * also keine USD-Reihe, auch wenn das Objekt bei Pro oder durch einen englischen Posten derselben Kombination eine hat.
 */
export function historyForLanguage<T extends Pick<ItemPriceHistory, 'series'>>(history: T | null | undefined, language: string): T | null {
  if (!history) return null;
  return { ...history, series: history.series.filter(s => { const languages = priceKeyRules(s.source).languages; return !languages || languages.includes(language); }) };
}

/**
 * Verläufe mehrerer Objekte je Variante (Oberfläche T2.5): `itemPriceHistory` je Kombination, `null` wo das Konto keinen
 * Verlauf sieht. Nur (Objekt, Variante) mit Verlauf bekommen einen Eintrag; die Sichtbarkeit entscheidet der Kern.
 * Schlüssel ist `itemId` für Sealed und `itemId\t<variante>` für Karten-Varianten.
 */
export function itemHistories(
  ctx: UserContext, items: { itemId: string; variant: string | null; kind: 'card' | 'sealed' }[], opts: { now?: Date; timezone?: string } = {},
): Map<string, ItemPriceHistory | null> {
  const out = new Map<string, ItemPriceHistory | null>();
  for (const item of items) {
    const variant = item.kind === 'card' ? item.variant : null;
    const key = variant ? `${item.itemId}\t${variant}` : item.itemId;
    if (out.has(key)) continue;
    out.set(key, itemPriceHistory(ctx, item.itemId, variant, opts));
  }
  return out;
}

/**
 * Verlauf ab Tag `from` (erster erfolgreicher Abruf nach dem eigenen Besitz): Zeiträume beginnen frühestens dort; ein
 * angeschnittener Zeitraum beginnt mit dem Wert, der an `from` galt. Ohne `from` (noch kein Abruf seither) kein Verlauf.
 */
export function clipHistory(history: PriceHistory, from: string | null): PriceHistory {
  if (from === null) return { periods: [], points: [], suspects: [] };
  const inside = (day: string, p: { from: string; to: string | null }) => p.from <= day && (p.to === null || day < p.to);
  const periods: PriceHistory['periods'] = []; const points: PriceHistory['points'] = [];
  for (const period of history.periods) {
    if (period.to !== null && period.to <= from) continue;
    const start = period.from < from ? from : period.from; periods.push({ from: start, to: period.to });
    const own = history.points.filter(p => inside(p.day, period));
    const carried = own.filter(p => p.day <= start).at(-1);
    if (carried && carried.day < start) points.push({ day: start, minor: carried.minor });
    points.push(...own.filter(p => p.day >= start));
  }
  // Gehaltene Tage sind je Tag entschieden (ohne Gedächtnis): ab dem ersten eigenen Abruftag gleich, ob vorher jemand beobachtete.
  return { periods, points, suspects: history.suspects.filter(s => s.day >= from && periods.some(p => inside(s.day, p))) };
}
