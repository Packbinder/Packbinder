import { and, eq } from 'drizzle-orm';
import type { UserContext } from '../auth/types';
import type { EntryFilter } from '../collection/types';
import { collectionRead, collectionTransaction } from '../collection/transaction';
import { catalogGame, catalogItem, catalogPriceKey } from '../db/schema/catalog';
import { sourceModules } from '../modules/sources';
import { gameModules } from '../modules/games';
import { priceOutlierThreshold, priceSourceOrder, sourceEnabled } from '../settings';
import { getRuntime } from '../runtime';
import { calendarDay, type PriceHint } from './import';
import { withPriceRead, type PriceAtDay, type PriceRead, type SeriesKey } from './store/read';
import { ownedVariants, ownVariantsSince, valueEntries } from './repo/values';
import { valueRuleState } from './repo/value-rules';
import { activeItemsOfEnabledGames, ambiguousKeysOf, ambiguousKeysOfItems, priceKeysOfItems } from '../userdata/instance/pricing';
import { decideOutlier } from './outliers';
import { referenceFields } from './references';
import { priceProfile, priceVisibility } from './visibility';
import { availableCurrencies, BASE_CURRENCY } from './currency';
import type { Db } from '../db/client';
import type { GameManifest } from '../modules/game-manifest';
export type ValueTotals = {
  market: Record<string, { minor: number; pieces: number }>;
  purchaseFallback: { minor: number; pieces: number }; withoutValue: { pieces: number };
  cost: { minor: number; pieces: number; unknownPieces: number }; difference: { minor: number; comparablePieces: number };
  priceDay: string | null; hints: PriceHint[]; /** Stücke, deren Marktwert ein gehaltener Ausreißer ist (Summe hält den zugelassenen Wert). */
  heldPieces: number;
};
export type ValuedEntry = {
  id: string; gameId: string; kind: 'card' | 'sealed'; folderId: string | null; quantity: number; purchaseMinor: number | null;
  /** Währung des Kaufpreises; Einstand, Kaufpreis-Ersatz und Differenz zählen nur in dieser Währung (Spec Preise §7.7). */
  purchaseCurrency: string;
  basis: 'market' | 'purchase' | 'none'; minor: number | null; source: string | null; attribution: { de: string; en: string } | null;
  priceDay: string | null; hints: PriceHint[]; /** Rohwert auffällig, die Summe hält den letzten zugelassenen Wert (Spec Preise §5). */
  held: boolean; /** nur bei `held`: Rohwert je Stück. */
  /** Nur bei `held`: Rohwert der Quelle und gezählter Durchschnitt je Stück (Spec §5). */
  rawMinor?: number; countedMinor?: number;
  /** Nur mit Abschlag unter 100 % (Spec Abschlag §3): Marktwert je Stück davor und der Faktor in Prozent. */
  discount?: { marketMinor: number; percent: number };
};
/** `bySet`: je Set des Objekts (`''` ohne Set), für die Köpfe der Bestandsliste „nach Set“ (Spec Set-Fortschritt A2). */
export type CurrencySummary = { total: ValueTotals; byGame: Record<string, ValueTotals>; byFolder: Record<string, ValueTotals>; bySet: Record<string, ValueTotals>; byKind: Partial<Record<'card' | 'sealed', ValueTotals>>; entries: ValuedEntry[] };
/**
 * Bestandswert (Spec Preise §7.4): die Felder oben sind der EUR-Teil wie bisher; `byCurrency` hat je angebotener Währung (EUR immer,
 * USD nur mit eingeschalteter Quelle) eine eigene Summe mit denselben Posten in derselben Reihenfolge. Nie über Währungen addieren.
 */
export type ValueSummary = CurrencySummary & { byCurrency: Record<string, CurrencySummary>; /** Nur mit eingeschaltetem Abschlag (Spec Abschlag §3). */ valueRulesOn?: true };
export function emptyTotals(): ValueTotals { return { market: {}, purchaseFallback: { minor: 0, pieces: 0 }, withoutValue: { pieces: 0 }, cost: { minor: 0, pieces: 0, unknownPieces: 0 }, difference: { minor: 0, comparablePieces: 0 }, priceDay: null, hints: [], heldPieces: 0 }; }
function accumulate(total: ValueTotals, entry: ValuedEntry, currency: string) {
  const { quantity, purchaseMinor, minor } = entry;
  if (entry.basis === 'market') { const part = total.market[entry.source!] ??= { minor: 0, pieces: 0 }; part.minor += minor!; part.pieces += quantity; }
  else if (entry.basis === 'purchase') { total.purchaseFallback.minor += minor!; total.purchaseFallback.pieces += quantity; }
  else total.withoutValue.pieces += quantity;
  // Einstand und Differenz nur mit Posten derselben Kaufpreiswährung; umgerechnet wird nie.
  if (entry.purchaseCurrency === currency) {
    if (purchaseMinor === null) total.cost.unknownPieces += quantity;
    else { total.cost.minor += purchaseMinor * quantity; total.cost.pieces += quantity; if (minor !== null) { total.difference.minor += minor - purchaseMinor * quantity; total.difference.comparablePieces += quantity; } }
  }
  if (entry.priceDay && (!total.priceDay || entry.priceDay < total.priceDay)) total.priceDay = entry.priceDay;
  if (entry.held) total.heldPieces += entry.quantity;
  total.hints = [...new Set([...total.hints, ...entry.hints])];
}
// `day`: Kalendertag direkt statt aus `now` (Öffnen: Marktwert am Tag der Öffnung, Spec Öffnen §2).
export type PriceOpts = { now?: Date; timezone?: string; maxAgeDays?: number; day?: string };
// `read`: eine Lesesitzung je Berechnung (Spec Preise §4.2); `mode`: Summen lesen zugelassene, Einzelwerte rohe Werte.
// `owner`: bei Hobby und Sammler gilt ein Marktwert für das Konto erst ab seinem ersten eigenen erfolgreichen Abruf nach dem
// Besitzbeginn (`owned_since`, Entscheid Oliver 25.10.2026); davor Kaufpreis-Ersatz bzw. ohne Wert. Bei Pro `null`.
type PriceContext = { db: Db; day: string; maxAgeDays: number; order: string[]; sources: ReturnType<typeof sourceModules>; keysByItem: Map<string, typeof catalogPriceKey.$inferSelect[]>; prices: Map<string, PriceAtDay>; read: PriceRead; mode: 'admitted' | 'raw';
  enabled: Map<string, boolean>; owner: UserContext | null; ownSince: Map<string, string> | null; runs: Map<string, { at: string[]; firstDay: string[] }> };
function withPriceContext<T>(db: Db, opts: PriceOpts, mode: PriceContext['mode'], fn: (pc: PriceContext) => T, owner: UserContext | null = null): T {
  let timezone = opts.timezone ?? process.env.TZ ?? 'Europe/Berlin';
  let maxAgeDays = opts.maxAgeDays ?? Number(process.env.PRICE_MAX_AGE_DAYS ?? 7);
  try { const runtime = getRuntime(); if (runtime.db === db) { timezone = opts.timezone ?? runtime.config.timezone; maxAgeDays = opts.maxAgeDays ?? runtime.config.priceMaxAgeDays; } } catch { /* An explicit ctx.db also works outside the runtime, e.g. in a worker. */ }
  const day = opts.day ?? calendarDay(opts.now ?? new Date(), timezone);
  return withPriceRead(db, { day, maxAgeDays }, read => fn({ db, day, maxAgeDays, order: priceSourceOrder(db), sources: sourceModules(), keysByItem: new Map(), prices: new Map(), read, mode,
    enabled: new Map(),
    owner: owner && priceVisibility(priceProfile(db)).history === 'own' ? owner : null, ownSince: null, runs: new Map() }) as T extends PromiseLike<unknown> ? never : T);
}
// Quellenschalter gelten für die ganze synchrone Berechnung; kein Zustand über Aufrufe hinweg.
function sourceOn(pc: PriceContext, source: string): boolean {
  let enabled = pc.enabled.get(source);
  if (enabled === undefined) { enabled = sourceEnabled(pc.db, source); pc.enabled.set(source, enabled); }
  return enabled;
}
// Market unit price of one (item, variant) by the manifest rules in the configured source order; null without one.
// Gemeinsame Vorbereitung für `unitPrice` und `unitPriceCurrent`: Regeln in Quellen-Reihenfolge, Preis-Schlüssel, Hinweise.
// `currency`: nur Quellen dieser Währung, nie Rückfall über Währungen (Spec Preise §7.4); `language`: Quellen mit Sprachregel nur für
// Posten in diesen Sprachen (USD nur Englisch, §7.3), `null` ohne Posten (Katalog).
function unitPriceSetup(pc: PriceContext, kind: 'card' | 'sealed', manifest: GameManifest, itemId: string, variant: string | null, currency: string, language: string | null) {
  const { db } = pc;
  const fits = (source: string) => { const spec = pc.sources.find(s => s.id === source); return (spec?.currency ?? 'EUR') === currency && (language === null || !spec?.marketLanguages || spec.marketLanguages.includes(language)); };
  const rules = (kind === 'card' ? manifest.priceKeys[variant!] ?? [] : manifest.sealedPriceKeys).filter(rule => fits(rule.source));
  // Unlisted sources retain their original manifest order after the configured prefix.
  const rank = (id: string) => { const n = pc.order.indexOf(id); return n < 0 ? pc.order.length : n; };
  rules.sort((a, b) => rank(a.source) - rank(b.source));
  const hints = new Set<PriceHint>();
  let keys = pc.keysByItem.get(itemId);
  if (!keys) {
    // Quellen mit `exclusivePriceKeys`: ein mehrdeutiger Schlüssel liefert beim Lesen nie einen Preis (Spec Preise §7.3), auch keinen gespeicherten.
    const ambiguous = new Map(pc.sources.filter(s => s.exclusivePriceKeys).map(s => [s.id, ambiguousKeysOf(db, itemId, s.id)]));
    keys = db.select().from(catalogPriceKey).where(eq(catalogPriceKey.itemId, itemId)).all().filter(k => !ambiguous.get(k.source)?.has(`${k.externalId}\t${k.field}`));
    pc.keysByItem.set(itemId, keys);
  }
  return { rules, keys, hints };
}
function unitPrice(pc: PriceContext, manifest: GameManifest, gameId: string, kind: 'card' | 'sealed', itemId: string, variant: string | null, currency: string, language: string | null) {
  const { rules, keys, hints } = unitPriceSetup(pc, kind, manifest, itemId, variant, currency, language);
  for (const rule of rules) {
    const key = keys.find(k => k.variant === (variant ?? '') && k.source === rule.source && k.field === rule.field); if (!key) continue;
    if (!sourceOn(pc, rule.source)) { hints.add('source-off'); continue; }
    const cacheKey = JSON.stringify([gameId, key.source, key.externalId, key.field]);
    let price = pc.prices.get(cacheKey);
    if (!price) { price = pc.read[pc.mode]({ gameId, source: key.source, externalId: key.externalId, field: key.field }); pc.prices.set(cacheKey, price); }
    for (const hint of price.hints) hints.add(hint);
    if (price.minor !== null && pc.sources.some(s => s.id === rule.source) && ownedAt(pc, gameId, kind, itemId, variant, key, price.priceDay)) {
      // Rohwert desselben Abrufstands in derselben Lesesitzung, nur wenn die Summe einen Ausreißer hält.
      const raw = (price.held && pc.read.raw({ gameId, source: key.source, externalId: key.externalId, field: key.field }).minor) ?? undefined;
      return { unit: price.minor, source: rule.source, priceDay: price.priceDay, hints, held: price.held === true, raw };
    }
  }
  return { unit: null, source: null, priceDay: null, hints, held: false, raw: undefined };
}
// Bei Hobby und Sammler: gilt der Stand `priceDay` schon für das Konto, also ab dem ersten eigenen erfolgreichen Abruf nach dem
// Besitzbeginn dieser (Objekt, Variante)? So hängt kein Wert davon ab, ob ein anderes Konto die Kombination vorher besaß.
function ownedAt(pc: PriceContext, gameId: string, kind: 'card' | 'sealed', itemId: string, variant: string | null, key: { source: string; externalId: string; field: string }, priceDay: string | null): boolean {
  if (!pc.owner) return true;
  if (!priceDay) return false;
  // Je Berechnung einmal: Besitzbeginne des Kontos und je (Spiel, Quelle) die ok-Abrufe; je Posten nur eine Suche im Speicher.
  pc.ownSince ??= ownVariantsSince(pc.owner);
  // Quellen mit Sprachregel: Besitzbeginn nur über eigene Posten in diesen Sprachen (sonst verriete ein älterer Posten in anderer Sprache
  // den fremden Abruf, Spec Preise §2/§7.3).
  const combo = `${itemId}\t${kind === 'card' ? variant ?? '' : ''}`; const languages = pc.sources.find(s => s.id === key.source)?.marketLanguages;
  const since = languages ? languages.map(l => pc.ownSince!.get(`${combo}\t${l}`)).filter((v): v is string => !!v).sort()[0] : pc.ownSince.get(combo); if (!since) return false;
  const runKey = `${gameId}\t${key.source}`;
  let runs = pc.runs.get(runKey);
  if (!runs) {
    const all = pc.read.okRuns({ gameId, source: key.source, externalId: key.externalId, field: key.field });
    // Erster ok-Tag ab Index i = kleinster Tag aller Abrufe mit Zeitpunkt ≥ at[i] (Wiederholungen können später veröffentlichen).
    const firstDay = new Array<string>(all.length);
    for (let i = all.length - 1; i >= 0; i--) firstDay[i] = i + 1 < all.length && firstDay[i + 1] < all[i].day ? firstDay[i + 1] : all[i].day;
    runs = { at: all.map(r => r.at), firstDay }; pc.runs.set(runKey, runs);
  }
  let lo = 0; let hi = runs.at.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (runs.at[mid] < since) lo = mid + 1; else hi = mid; }
  return lo < runs.at.length && priceDay >= runs.firstDay[lo];
}
// Market unit price like `unitPrice`, but from the current stand of the price file (`read.current`); cache stays separate.
function unitPriceCurrent(pc: PriceContext, manifest: GameManifest, gameId: string, kind: 'card' | 'sealed', itemId: string, variant: string | null, currency: string) {
  const { rules, keys, hints } = unitPriceSetup(pc, kind, manifest, itemId, variant, currency, null);
  for (const rule of rules) {
    const key = keys.find(k => k.variant === (variant ?? '') && k.source === rule.source && k.field === rule.field); if (!key) continue;
    if (!sourceOn(pc, rule.source)) { hints.add('source-off'); continue; }
    const cacheKey = `current:${JSON.stringify([gameId, key.source, key.externalId, key.field])}`;
    let price = pc.prices.get(cacheKey);
    if (!price) { price = pc.read.current({ gameId, source: key.source, externalId: key.externalId, field: key.field }); pc.prices.set(cacheKey, price); }
    for (const hint of price.hints) hints.add(hint);
    if (price.minor !== null && pc.sources.some(s => s.id === rule.source)) return { unit: price.minor, source: rule.source, priceDay: price.priceDay, hints, held: false, raw: undefined };
  }
  return { unit: null, source: null, priceDay: null, hints, held: false, raw: undefined };
}
/**
 * Abschlag je Zustand und Sprache des Kontos (Spec Abschlag §3): die eine Stelle der Rechnung. Faktoren werden multipliziert und kaufmännisch
 * auf Minor je Stück gerundet, ohne Zeile 100 %; `null`, wenn er aus ist. Wirkt nur auf den Marktwert von Karten im Wertweg, nie auf
 * `marketUnitsAtSync`: das ist das Gewicht beim Verteilen, und die Einstellung darf gespeicherte Einstände nie ändern. Auf gegradete Posten
 * wirkt kein Abschlag je Zustand, der Zustand steckt in der Note (Spec Grading §2); der je Sprache gilt weiter.
 */
function valueDiscount(ctx: UserContext): ((unit: number, row: { condition: string; language: string; gradeCompany: string | null }) => { unit: number; percent: number }) | null {
  const state = valueRuleState(ctx); if (!state.on) return null;
  const percents = new Map(state.rules.map(rule => [`${rule.kind}\t${rule.key}`, rule.percent]));
  return (unit, row) => {
    const factor = (row.gradeCompany !== null ? 100 : percents.get(`condition\t${row.condition}`) ?? 100) * (percents.get(`language\t${row.language}`) ?? 100);
    return { unit: Math.floor((unit * factor + 5000) / 10000), percent: factor / 100 };
  };
}
export function collectionValueSync(ctx: UserContext, filter: EntryFilter = {}, opts: PriceOpts = {}): ValueSummary {
  const db = ctx.db ?? getRuntime().db;
  const discount = valueDiscount({ ...ctx, db });
  return withPriceContext(db, opts, 'admitted', pc => {
    const sources = pc.sources; const games = gameModules();
    const summaries = new Map(availableCurrencies(db).map(c => [c, { total: emptyTotals(), byGame: {}, byFolder: {}, bySet: {}, byKind: {}, entries: [] } as CurrencySummary]));
    const rows = valueEntries({ ...ctx, db }, filter);
    loadPriceKeys(pc, [...new Set(rows.flatMap(row => row.entry.itemId ? [row.entry.itemId] : []))]);
    for (const { entry, gameId, kind, setId } of rows) {
      const manifest = games.find(g => g.manifest.id === gameId)?.manifest; if (!manifest) continue;
      // Je Währung eine eigene Wahl unter ihren Quellen (Spec §7.4); Kaufpreis-Ersatz nur in der Kaufpreiswährung des Postens.
      for (const [currency, result] of summaries) {
        let source: string | null = null; let unit: number | null = null; let priceDay: string | null = null; let hints = new Set<PriceHint>();
        let held = false; let rawMinor: number | undefined;
        if (entry.itemId) ({ unit, source, priceDay, hints, held, raw: rawMinor } = unitPrice(pc, manifest, gameId, kind, entry.itemId, entry.variant, currency, entry.language));
        const basis = unit !== null ? 'market' : entry.purchaseCurrency === currency && entry.purchaseMinor !== null && entry.purchaseMinor > 0 ? 'purchase' : 'none';
        if (basis === 'purchase') unit = entry.purchaseMinor;
        const market = unit;
        const discounted = basis === 'market' && kind === 'card' && discount ? discount(market!, entry) : null;
        if (discounted) unit = discounted.unit;
        const valued: ValuedEntry = { id: entry.id, gameId, kind, folderId: entry.folderId, quantity: entry.quantity, purchaseMinor: entry.purchaseMinor, purchaseCurrency: entry.purchaseCurrency,
          basis, minor: unit === null ? null : unit * entry.quantity, source, attribution: source ? sources.find(s => s.id === source)!.attribution : null, priceDay, hints: [...hints],
          held: held && basis === 'market', ...(held && basis === 'market' && rawMinor !== undefined && { rawMinor, countedMinor: market! }),
          ...(discounted && discounted.percent !== 100 && { discount: { marketMinor: market!, percent: discounted.percent } }) };
        result.entries.push(valued); accumulate(result.total, valued, currency); accumulate(result.byGame[gameId] ??= emptyTotals(), valued, currency);
        accumulate(result.byFolder[entry.folderId ?? ''] ??= emptyTotals(), valued, currency); accumulate(result.byKind[kind] ??= emptyTotals(), valued, currency);
        accumulate(result.bySet[setId ?? ''] ??= emptyTotals(), valued, currency);
      }
    }
    const byCurrency = Object.fromEntries(summaries);
    return { ...byCurrency[BASE_CURRENCY], byCurrency, ...(discount && { valueRulesOn: true as const }) };
  }, { ...ctx, db });
}

/**
 * Marktwert je Stück am Tag `day` in `currency` über denselben Preisweg wie der Bestandswert (Spec Öffnen §2): Quellen-Reihenfolge und
 * -Schalter, Sprache des Postens, zugelassener Wert und bei Hobby und Sammler Sichtbarkeit erst ab dem eigenen Besitzbeginn aktiver
 * Posten. `null`, wenn das Konto dort keinen Preis sähe; eigene Produkte und ausgeschaltete Spiele haben keinen. Innerhalb einer Transaktion.
 */
export function marketUnitsAtSync(ctx: UserContext, day: string, currency: string, rows: { itemId: string | null; variant: string | null; language: string }[]): (number | null)[] {
  const db = ctx.db ?? getRuntime().db;
  return withPriceContext(db, { day }, 'admitted', pc => {
    const games = gameModules();
    return rows.map(row => {
      if (!row.itemId) return null;
      const item = db.select({ gameId: catalogItem.gameId, kind: catalogItem.kind }).from(catalogItem)
        .innerJoin(catalogGame, and(eq(catalogGame.id, catalogItem.gameId), eq(catalogGame.enabled, true))).where(eq(catalogItem.id, row.itemId)).get();
      const manifest = item && games.find(g => g.manifest.id === item.gameId)?.manifest; if (!item || !manifest) return null;
      return unitPrice(pc, manifest, item.gameId, item.kind, row.itemId, item.kind === 'card' ? row.variant : null, currency, row.language).unit;
    });
  }, { ...ctx, db });
}

export type MarketCompare = { fromMinor: number; toMinor: number; source: string; priceDay: string | null };
/**
 * Vergleich zweier Stichtage (Spec Rückblick §4), gebündelt in einer Lesesitzung: je Posten der zugelassene Stückpreis wie im Bestandswert (Quellen-
 * Reihenfolge, Schalter, Sprache, Besitzbeginn), in einer Währung. Beide Tage müssen dieselbe Quelle ergeben, sonst `null`: ein Quellenwechsel ist kein Marktverlauf.
 */
export function marketCompareSync(ctx: UserContext, query: { from: string; to: string; currency: string; rows: { itemId: string; gameId: string; kind: 'card' | 'sealed'; variant: string | null; language: string; condition: string; gradeCompany: string | null }[] }): (MarketCompare | null)[] {
  const db = ctx.db ?? getRuntime().db;
  const discount = valueDiscount({ ...ctx, db });
  return withPriceContext(db, { day: query.to }, 'admitted', pc => {
    const atFrom: PriceContext = { ...pc, day: query.from, read: pc.read.atDay(query.from), prices: new Map() };
    const manifests = new Map(gameModules().map(g => [g.manifest.id, g.manifest]));
    loadPriceKeys(pc, [...new Set(query.rows.map(row => row.itemId))]);
    return query.rows.map(row => {
      const manifest = manifests.get(row.gameId); if (!manifest) return null;
      const variant = row.kind === 'card' ? row.variant : null;
      const from = unitPrice(atFrom, manifest, row.gameId, row.kind, row.itemId, variant, query.currency, row.language);
      const to = unitPrice(pc, manifest, row.gameId, row.kind, row.itemId, variant, query.currency, row.language);
      if (from.unit === null || to.unit === null || !to.source || from.source !== to.source) return null;
      const worth = (unit: number) => (row.kind === 'card' && discount ? discount(unit, row).unit : unit);
      return { fromMinor: worth(from.unit), toMinor: worth(to.unit), source: to.source, priceDay: to.priceDay };
    });
  }, { ...ctx, db });
}

/** Verschiedene (Objekt, Variante) der genannten Katalog-Objekte überhaupt, ohne Rücksicht auf Besitz, nur eingeschaltete
 * Spiele und aktive Objekte; Sealed mit Variante `''`. Nur Instanz-Tabellen; T2.4 bekommt bei Sammler und Pro auch die
 * fremde Kombination den aktuellen Stand der Preisdatei. Die Varianten kommen aus den schon geladenen Preis-Schlüsseln
 * (`loadPriceKeys`, ohne mehrdeutige: deren Kombination hätte ohnehin keinen Preis), nach Objekt und Variante geordnet. */
function catalogVariants(pc: PriceContext, itemIds: string[]): { itemId: string; variant: string; gameId: string; kind: 'card' | 'sealed' }[] {
  const out: { itemId: string; variant: string; gameId: string; kind: 'card' | 'sealed' }[] = [];
  // In Stapeln zu 500, ohne Kappung: die Wert-Sortierung (Spec TCG-27) fragt alle Objekte einer Liste.
  for (let i = 0; i < itemIds.length; i += KEY_BATCH) {
    for (const item of activeItemsOfEnabledGames(pc.db, itemIds.slice(i, i + KEY_BATCH))) {
      for (const variant of [...new Set((pc.keysByItem.get(item.id) ?? []).map(k => k.variant || ''))]) out.push({ itemId: item.id, variant, gameId: item.gameId, kind: item.kind });
    }
  }
  return out.sort((a, b) => (a.itemId < b.itemId ? -1 : a.itemId > b.itemId ? 1 : a.variant < b.variant ? -1 : a.variant > b.variant ? 1 : 0));
}

export type CatalogPrice = { variant: string; minor: number; /** Währung des Preises (die der Quelle). */ currency: string; source: string; attribution: { de: string; en: string }; priceDay: string | null };
/**
 * Preise der Katalog-Ansicht (Nachtrag 2026-10-23, T2.4): Stückpreis je (Objekt, Variante), die das Konto gerade selbst
 * besitzt; Sealed mit Variante `''`. Bei Profil Sammler und Pro zusätzlich fremde (Objekt, Variante) über den
 * `read.current`-Stand der Preisdatei (nur am jüngsten `ok`-Abruf; `pc.mode` bleibt `raw`, `held` nie gesetzt).
 * Kein Rückfall auf andere Varianten, kein Kaufpreis-Ersatz; ohne Marktpreis kein Eintrag. Die einzige Stelle, die der
 * Preisumfang einer späteren Stufe erweitert.
 */
export async function catalogPrices(ctx: UserContext, itemIds: string[], opts: PriceOpts & { /** Standard nur EUR; je angebotener Währung eine eigene Wahl (Spec §7.4). */ currencies?: string[] } = {}): Promise<Map<string, CatalogPrice[]>> {
  return collectionTransaction(ctx, scoped => withPriceContext(scoped.db!, opts, 'raw', pc => {
    const out = new Map<string, CatalogPrice[]>();
    eachCatalogPrice(scoped, pc, itemIds, opts.currencies ?? [BASE_CURRENCY], (itemId, variant, currency, price) => {
      const list = out.get(itemId) ?? []; out.set(itemId, list);
      list.push({ variant, minor: price.unit, currency, source: price.source, attribution: pc.sources.find(s => s.id === price.source)!.attribution, priceDay: price.priceDay });
    });
    return out;
  }, scoped));
}
/**
 * Die Regeln der Preise der Katalog-Ansicht an einer Stelle, für die Spalte (`catalogPrices`) und die Wert-Sortierung
 * (`catalogSortValuesSync`): je angebotener Währung erst die eigenen (Objekt, Variante) mit `unitPrice`, ab Sammler dann fremde
 * mit `unitPriceCurrent`, nur wo die eigene keinen Preis hat. Preis-Schlüssel gebündelt, beliebig viele Objekte.
 */
function eachCatalogPrice(ctx: UserContext, pc: PriceContext, itemIds: string[], wanted: string[], push: (itemId: string, variant: string, currency: string, price: { unit: number; source: string; priceDay: string | null }) => void): void {
  const games = gameModules(); const offered = availableCurrencies(pc.db); const currencies = wanted.filter(c => offered.includes(c));
  if (!itemIds.length || !currencies.length) return;
  const owned = ownedVariants(ctx, itemIds); const all = priceVisibility(priceProfile(pc.db)).current === 'all';
  // Preis-Schlüssel gebündelt, nur für Objekte, die gelesen werden (bei Hobby die eigenen); fremde aktuelle Preise vorab gebündelt.
  loadPriceKeys(pc, all ? itemIds : [...new Set(owned.map(o => o.itemId))]);
  const foreign = all ? catalogVariants(pc, itemIds) : [];
  prefetchCurrent(pc, foreign, currencies);
  for (const currency of currencies) {
    const priced = new Set<string>();
    const add = (itemId: string, variant: string, price: ReturnType<typeof unitPrice>) => {
      if (price.unit === null || !price.source) return;
      priced.add(`${itemId}\t${variant}`); push(itemId, variant, currency, { unit: price.unit, source: price.source, priceDay: price.priceDay });
    };
    // Eigene Kombinationen: Quellen mit Sprachregel gelten erst ab einem eigenen Posten in dieser Sprache (`ownedAt`).
    for (const entry of owned) {
      const manifest = games.find(g => g.manifest.id === entry.gameId)?.manifest; if (!manifest) continue;
      add(entry.itemId, entry.variant, unitPrice(pc, manifest, entry.gameId, entry.kind, entry.itemId, entry.kind === 'card' ? entry.variant : null, currency, null));
    }
    // Ab Sammler: auch fremde Kombinationen, aber nur der aktuelle Stand (`read.current`) – nie Verlauf oder Marken.
    for (const entry of foreign) {
      if (priced.has(`${entry.itemId}\t${entry.variant}`)) continue;
      const manifest = games.find(g => g.manifest.id === entry.gameId)?.manifest; if (!manifest) continue;
      add(entry.itemId, entry.variant, unitPriceCurrent(pc, manifest, entry.gameId, entry.kind, entry.itemId, entry.kind === 'card' ? entry.variant : null, currency));
    }
  }
}
// Aktuelle Preise (`read.current`) aller Schlüssel der genannten (Objekt, Variante) vorab gebündelt in den Zwischenspeicher der Berechnung;
// `unitPriceCurrent` liest danach dieselben Werte wie einzeln (`currentMany` gleicht `current`). Nur eingeschaltete Quellen dieser Währungen.
function prefetchCurrent(pc: PriceContext, entries: { itemId: string; variant: string; gameId: string }[], currencies: string[]): void {
  const groups = new Map<string, { gameId: string; source: string; field: string; ids: Set<string> }>();
  for (const entry of entries) {
    for (const key of pc.keysByItem.get(entry.itemId) ?? []) {
      if (key.variant !== entry.variant) continue;
      const spec = pc.sources.find(s => s.id === key.source);
      if (!spec || !currencies.includes(spec.currency ?? 'EUR') || !sourceOn(pc, key.source)) continue;
      const group = `${entry.gameId}\t${key.source}\t${key.field}`;
      let found = groups.get(group); if (!found) { found = { gameId: entry.gameId, source: key.source, field: key.field, ids: new Set() }; groups.set(group, found); }
      found.ids.add(key.externalId);
    }
  }
  for (const { gameId, source, field, ids } of groups.values()) {
    for (const [externalId, price] of pc.read.currentMany({ gameId, source, field }, [...ids])) pc.prices.set(`current:${JSON.stringify([gameId, source, externalId, field])}`, price);
  }
}
/**
 * Sortierwert der Katalog-Ansicht (Spec TCG-27 §2): je Objekt der höchste Preis, den die Spalte „Preis“ in `currency` zeigt, über alle
 * Varianten, genau nach den Regeln von `catalogPrices` (Profil, eigene Varianten, Sprachregel, Quellen-Schalter). Eine Lesesitzung für
 * beliebig viele Objekte; ohne Preis kein Eintrag, nie 0. Läuft in der Transaktion des Aufrufers.
 */
export function catalogSortValuesSync(ctx: UserContext, itemIds: string[], currency: string, opts: PriceOpts = {}): Map<string, number> {
  const out = new Map<string, number>();
  if (!itemIds.length) return out;
  const db = ctx.db ?? getRuntime().db;
  withPriceContext(db, opts, 'raw', pc => eachCatalogPrice({ ...ctx, db }, pc, itemIds, [currency], (itemId, _variant, _currency, price) => {
    const max = out.get(itemId); if (max === undefined || price.unit > max) out.set(itemId, price.unit);
  }), ctx);
  return out;
}
// Summenmodus: Preis-Schlüssel vieler Objekte in Stapeln zu 500 statt einer Abfrage je Objekt, ohne stille Kappung; mehrdeutige
// Schlüssel von Quellen mit `exclusivePriceKeys` fallen wie in `unitPriceSetup` heraus (Spec Preise §7.3).
const KEY_BATCH = 500;

function loadPriceKeys(pc: PriceContext, itemIds: string[]): void {
  const exclusive = pc.sources.filter(s => s.exclusivePriceKeys).map(s => s.id);
  for (let i = 0; i < itemIds.length; i += KEY_BATCH) {
    const chunk = itemIds.slice(i, i + KEY_BATCH).filter(id => !pc.keysByItem.has(id));
    if (!chunk.length) continue;
    const ambiguous = new Map(exclusive.map(source => [source, ambiguousKeysOfItems(pc.db, chunk, source)]));
    for (const id of chunk) pc.keysByItem.set(id, []);
    for (const key of priceKeysOfItems(pc.db, chunk)) {
      if (!ambiguous.get(key.source)?.has(`${key.itemId}\t${key.externalId}\t${key.field}`)) pc.keysByItem.get(key.itemId)!.push(key);
    }
  }
}
/**
 * Zugelassener Stückpreis einer (Karte, Variante) für Summen über den Katalog: Quellen-Reihenfolge, -Schalter und Währung wie
 * `unitPrice`, ohne Besitz und ohne Sprache. Gelesen wird der Stand der jüngsten erfolgreichen Abrufe (`read.current`), den bei
 * Sammler auch Reihen ohne Verlauf haben; darauf dieselbe Ausreißerregel wie beim Import (`decideOutlier`, ohne Gedächtnis, Referenzen
 * desselben Abrufs) mit der Schwelle dieses Abrufs (`read.outlierThreshold`, in älteren Dateien die Instanzschwelle). So hängt der Wert
 * nie davon ab, ob ein anderes Konto die Kombination besitzt (gespeicherte Zulassungen gibt es bei Sammler nur für Reihen mit Verlauf),
 * und er gleicht bei Pro dem zugelassenen Wert von `collectionValue` am selben Stand, auch nach einer neuen Schwelle ohne neuen Import.
 */
function admittedUnit(pc: PriceContext, manifest: GameManifest, gameId: string, kind: 'card' | 'sealed', itemId: string, variant: string, currency: string, threshold: (key: SeriesKey) => number, on: (source: string) => boolean): AdmittedUnit | null {
  const { rules, keys } = unitPriceSetup(pc, kind, manifest, itemId, variant, currency, null);
  const read = (key: SeriesKey) => {
    const cacheKey = `current:${JSON.stringify([key.gameId, key.source, key.externalId, key.field])}`;
    let price = pc.prices.get(cacheKey);
    if (!price) { price = pc.read.current(key); pc.prices.set(cacheKey, price); }
    return price;
  };
  const current = (key: SeriesKey) => read(key).minor;
  for (const rule of rules) {
    const key = keys.find(k => k.variant === variant && k.source === rule.source && k.field === rule.field); if (!key) continue;
    if (!on(rule.source) || !pc.sources.some(s => s.id === rule.source)) continue;
    const series = { gameId, source: key.source, externalId: key.externalId };
    const price = read({ ...series, field: key.field }); const value = price.minor; if (value === null) continue;
    // Referenz 0 heißt wie beim Import „fehlt“.
    const refs = referenceFields(manifest, key.source, key.field);
    const reference = (field: string | null | undefined) => (field ? current({ ...series, field }) || null : null);
    const decision = decideOutlier({ value, avg7: reference(refs?.confirm), avg30: reference(refs?.base), threshold: threshold({ ...series, field: key.field }) });
    return { minor: decision.held ? decision.counted! : value, source: rule.source, priceDay: price.priceDay };
  }
  return null;
}
/** Zugelassener Stückpreis mit Quelle und Abrufstand, für die Quellenangabe der Summe (Spec Preise §7.7b). */
export type AdmittedUnit = { minor: number; source: string; priceDay: string | null };
/**
 * Summenmodus des Preiswegs (Spec Set-Fortschritt A2c, A3): zugelassener Stückpreis je (Karte, Variante) und Währung, etwa für die Kosten
 * bis vollständig. Eine Lesesitzung für alle Kombinationen, Preis-Schlüssel gebündelt, beliebig viele. Nur ab Sammler, wo das Konto
 * Katalogpreise fremder Kombinationen sieht; bei Hobby `null`. Schlüssel `itemId\tvariante`; ohne Preis kein Eintrag, nie 0.
 */
export function admittedCatalogUnitsSync(ctx: UserContext, combos: { gameId: string; itemId: string; variant: string; /** Standard Karte; Sealed mit Variante `''`. */ kind?: 'card' | 'sealed' }[], currencies: string[], opts: PriceOpts = {}): Map<string, Map<string, AdmittedUnit>> | null {
  const db = ctx.db ?? getRuntime().db;
  if (priceVisibility(priceProfile(db)).current !== 'all') return null;
  return withPriceContext(db, opts, 'admitted', pc => {
    const manifests = new Map(gameModules().map(g => [g.manifest.id, g.manifest]));
    const offered = availableCurrencies(db); const wanted = currencies.filter(c => offered.includes(c));
    const instanceThreshold = priceOutlierThreshold(db); const switches = new Map<string, boolean>(); const thresholds = new Map<string, number>();
    const on = (source: string) => { let value = switches.get(source); if (value === undefined) { value = sourceEnabled(db, source); switches.set(source, value); } return value; };
    const threshold = (key: SeriesKey) => {
      const cacheKey = `${key.gameId}\t${key.source}`; let value = thresholds.get(cacheKey);
      if (value === undefined) { value = pc.read.outlierThreshold(key) ?? instanceThreshold; thresholds.set(cacheKey, value); }
      return value;
    };
    loadPriceKeys(pc, [...new Set(combos.map(c => c.itemId))]);
    const out = new Map<string, Map<string, AdmittedUnit>>();
    for (const combo of combos) {
      const manifest = manifests.get(combo.gameId); if (!manifest) continue;
      for (const currency of wanted) {
        const unit = admittedUnit(pc, manifest, combo.gameId, combo.kind ?? 'card', combo.itemId, combo.variant, currency, threshold, on); if (unit === null) continue;
        const key = `${combo.itemId}\t${combo.variant}`;
        let units = out.get(key); if (!units) { units = new Map(); out.set(key, units); }
        units.set(currency, unit);
      }
    }
    return out;
  });
}
export async function collectionValue(ctx: UserContext, filter: EntryFilter = {}, opts: PriceOpts = {}): Promise<ValueSummary> {
  // Nur lesend (#102): die Übersicht nimmt keine Schreibsperre.
  return collectionRead(ctx, scoped => collectionValueSync(scoped, filter, opts));
}
