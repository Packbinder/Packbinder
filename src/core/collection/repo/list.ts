import { and, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import type { UserContext } from '../../auth/types';
import { getRuntime } from '../../runtime';
import { catalogGame, catalogItem, catalogSet } from '../../db/schema/catalog';
import { collectionEntry, ownProduct } from '../../db/schema/collection';
import { normalizeSearch } from '../../catalog/records';
import { gameModules } from '../../modules/games';
import type { PriceHint } from '../../pricing/import';
import { collectionValueSync, type ValuedEntry, type ValueSummary } from '../../pricing/value';
import { accountCurrenciesSync, BASE_CURRENCY } from '../../pricing/currency';
import { collectionRead } from '../transaction';
import { saleResult } from '../sale';
import { collectionConfig } from '../rules';
import { calendarDay } from '../../pricing/day';

// Listen des Bestands (Plan M5, B1): Katalog und eigene Produkte zusammen, mit `retired`-Objekten und Posten
// ausgeschalteter Spiele (ausgegraut, ohne Wert). Wert und Differenz kommen aus collectionValue, nie aus dem Client.
export const ENTRY_PAGE_SIZE = 50;
// `set`: Karten je Set, neuestes Set zuerst, im Set nach Nummer (Spec Set-Fortschritt A2, Köpfe in der Oberfläche).
export const ENTRY_SORTS = ['value', 'difference', 'name', 'number', 'set'] as const;
export type EntrySort = (typeof ENTRY_SORTS)[number];
export type Names = { de: string; en: string };
// `currencies`: angezeigte Währungen in Reihenfolge, die erste ist die Sortierwährung; Standard die Währungen des Kontos (Plan Preise T4.7a).
// `archive`: statt der aktiven die geöffneten und verkauften Posten (Spec Öffnen §1, Ansicht „Archiv“); sie haben keinen Wert.
// `archiveStatus`: nur geöffnete, nur verkaufte (Spec Verkaufen §2) oder die bestellten Posten (Spec Bestellt §2; die stehen nie im Archiv ohne Filter).
export type EntryListQuery = { kind: 'card' | 'sealed'; gameId?: string; folderId?: string | null; sort?: EntrySort; page?: number; locale?: 'de' | 'en'; currencies?: string[]; archive?: boolean;
  archiveStatus?: 'opened' | 'sold' | 'ordered';
  /** Nur dieser eigene Posten (Sprung „aus Öffnung“ zur Öffnung im Archiv). */ entryId?: string;
  /** Nur gegradete Posten (Spec Grading §3). */ graded?: boolean;
  /** Nur Posten dieses Sets (Spec Karten §1); die Summen von `collectionValue` folgen dem Filter nicht. */ setId?: string };
/** Wert eines Postens in einer Währung; die Differenz nur in seiner Kaufpreiswährung (Spec Preise §7.7), sonst `null`. */
export type EntryValue = {
  currency: string; basis: 'market' | 'purchase' | 'none'; valueMinor: number | null; differenceMinor: number | null;
  held: boolean; rawMinor: number | null; countedMinor: number | null; source: string | null; attribution: Names | null; priceDay: string | null; hints: PriceHint[];
  /** Nur mit Abschlag unter 100 % (Spec Abschlag §3): Marktwert je Stück davor und der Faktor. */ discount?: { marketMinor: number; percent: number };
};
export type EntryRow = {
  id: string; kind: 'card' | 'sealed'; gameId: string; gameName: Names; gameEnabled: boolean;
  itemId: string | null; ownProductId: string | null; own: boolean; retired: boolean;
  /** Eigenes Produkt aus dem Konto-Import, noch nicht zur Prüfung gegeben (Spec Umzug §2.2). */
  reviewHeld: boolean;
  name: { en: string; de: string | null }; set: { id: string; code: string; nameEn: string; nameDe: string | null; releaseDate: string | null } | null;
  number: string | null; category: string | null; variant: string | null; variantName: Names | null;
  // Erlaubte Merkmale fürs Bearbeiten: Sprachen des Objekts (sonst des Spiels) und, bei Karten, seine Varianten.
  languages: string[]; variants: { id: string; names: Names }[];
  language: string; condition: string; quantity: number; folderId: string | null; note: string;
  purchaseMinor: number | null; purchaseCurrency: string; purchaseDate: string | null; /** Einstand in der Kaufpreiswährung. */ costMinor: number | null;
  /** Je angezeigter Währung ein Wert; die Felder darunter sind der erste (Sortierwährung). */
  values: EntryValue[];
  basis: 'market' | 'purchase' | 'none'; valueMinor: number | null; differenceMinor: number | null;
  // Rohwert auffällig, die Summe hält den zugelassenen Wert (Spec Preise §5): Hinweis am Posten mit Rohwert je Stück.
  held: boolean; rawMinor: number | null; countedMinor: number | null;
  source: string | null; attribution: Names | null; priceDay: string | null; hints: PriceHint[];
  /** Spec Öffnen §1: Status und Datum des Wechsels; `purchaseManual`: Kaufpreis von Hand (verteilt nicht neu). */
  status: 'active' | 'opened' | 'sold' | 'ordered'; statusAt: string | null; purchaseManual: boolean;
  /** Herkunft „aus Öffnung: <Produkt>, <Datum>“ (Spec Öffnen §5); `null` ohne Herkunft. */
  openedFrom: { id: string; name: { en: string; de: string | null }; statusAt: string | null } | null;
  /** Verkauf (Spec Verkaufen §2) nur bei `sold`: Felder, Erlös, Einstand und Gewinn; `null` darin heißt unbekannt. Datum ist `statusAt`. */
  sale: { priceMinor: number | null; currency: string | null; feesMinor: number | null; platform: string | null; revenueMinor: number | null; costMinor: number | null; profitMinor: number | null } | null;
  /** Grading (Spec Grading §1), `null` bei einer Rohkarte. */
  grade: { company: string; label: string; cert: string | null } | null;
};
export type EntryListPage = { rows: EntryRow[]; total: number; page: number; pages: number; pageSize: number; sort: EntrySort; value: ValueSummary };
type ValueOpts = { now?: Date; timezone?: string; maxAgeDays?: number };

const database = (ctx: UserContext) => ctx.db ?? getRuntime().db;
const objectGame = sql<string>`coalesce(${catalogItem.gameId}, ${ownProduct.gameId})`;
const objectKind = sql<'card' | 'sealed'>`coalesce(${catalogItem.kind}, ${ownProduct.kind})`;

function rawRows(ctx: UserContext, query: EntryListQuery) {
  return database(ctx).select({ entry: collectionEntry, item: catalogItem, own: ownProduct, set: catalogSet, gameId: objectGame, kind: objectKind, enabled: catalogGame.enabled })
    .from(collectionEntry)
    .leftJoin(catalogItem, eq(catalogItem.id, collectionEntry.itemId))
    .leftJoin(ownProduct, and(eq(ownProduct.id, collectionEntry.ownProductId), eq(ownProduct.userId, ctx.userId)))
    .leftJoin(catalogSet, eq(catalogSet.id, sql`coalesce(${catalogItem.setId}, ${ownProduct.setId})`))
    .leftJoin(catalogGame, eq(catalogGame.id, objectGame))
    .where(and(eq(collectionEntry.userId, ctx.userId),
      query.archive ? (query.archiveStatus ? eq(collectionEntry.status, query.archiveStatus) : inArray(collectionEntry.status, ['opened', 'sold'])) : eq(collectionEntry.status, 'active'),
      eq(objectKind, query.kind), query.gameId ? eq(objectGame, query.gameId) : undefined,
      query.folderId === null ? isNull(collectionEntry.folderId) : query.folderId !== undefined ? eq(collectionEntry.folderId, query.folderId) : undefined,
      query.entryId !== undefined ? eq(collectionEntry.id, query.entryId) : undefined, query.graded ? isNotNull(collectionEntry.gradeCompany) : undefined,
      query.setId !== undefined ? eq(catalogSet.id, query.setId) : undefined))
    .all();
}

/**
 * Sets mit eigenen aktiven Posten einer Art (Spec Karten §1, Auswahl des Set-Filters), neuestes zuerst, ohne Datum am Ende; nach Spiel
 * und Ordner (`null` = ohne Ordner) begrenzt wie die Liste.
 */
export async function entrySets(ctx: UserContext, query: { kind: 'card' | 'sealed'; gameId?: string; folderId?: string | null }): Promise<{ id: string; code: string; nameEn: string; nameDe: string | null }[]> {
  return database(ctx).selectDistinct({ id: catalogSet.id, code: catalogSet.code, nameEn: catalogSet.nameEn, nameDe: catalogSet.nameDe, releaseDate: catalogSet.releaseDate })
    .from(collectionEntry)
    .leftJoin(catalogItem, eq(catalogItem.id, collectionEntry.itemId))
    .leftJoin(ownProduct, and(eq(ownProduct.id, collectionEntry.ownProductId), eq(ownProduct.userId, ctx.userId)))
    .innerJoin(catalogSet, eq(catalogSet.id, sql`coalesce(${catalogItem.setId}, ${ownProduct.setId})`))
    .where(and(eq(collectionEntry.userId, ctx.userId), eq(collectionEntry.status, 'active'), eq(objectKind, query.kind), query.gameId ? eq(objectGame, query.gameId) : undefined,
      query.folderId === null ? isNull(collectionEntry.folderId) : query.folderId !== undefined ? eq(collectionEntry.folderId, query.folderId) : undefined))
    .orderBy(sql`${catalogSet.releaseDate} IS NULL`, sql`${catalogSet.releaseDate} DESC`, catalogSet.code, catalogSet.id).all()
    .map(({ releaseDate: _day, ...set }) => { void _day; return set; });
}

/** Name und Datum der Öffnungen, aus denen die genannten Posten stammen (Eltern sind immer `opened`). */
function openings(ctx: UserContext, ids: string[]): Map<string, NonNullable<EntryRow['openedFrom']>> {
  if (!ids.length) return new Map();
  const rows = database(ctx).select({ id: collectionEntry.id, statusAt: collectionEntry.statusAt, item: catalogItem, own: ownProduct }).from(collectionEntry)
    .leftJoin(catalogItem, eq(catalogItem.id, collectionEntry.itemId))
    .leftJoin(ownProduct, and(eq(ownProduct.id, collectionEntry.ownProductId), eq(ownProduct.userId, ctx.userId)))
    .where(and(eq(collectionEntry.userId, ctx.userId), eq(collectionEntry.status, 'opened'), inArray(collectionEntry.id, [...new Set(ids)]))).all();
  return new Map(rows.map(r => [r.id, { id: r.id, statusAt: r.statusAt, name: r.item ? { en: r.item.nameEn, de: r.item.nameDe } : { en: r.own?.name ?? '', de: null } }]));
}

const collator = (locale: string) => new Intl.Collator(locale, { numeric: true, sensitivity: 'base' });
const desc = (a: number | null, b: number | null) => (a === null ? (b === null ? 0 : 1) : b === null ? -1 : b - a);

/** Eine Seite Posten einer Art, gefiltert nach Spiel und Ordner (`null` = ohne Ordner), sortiert und zu 50 geblättert. */
export async function listEntryRows(ctx: UserContext, query: EntryListQuery, opts: ValueOpts = {}): Promise<EntryListPage> {
  const sort: EntrySort = ENTRY_SORTS.includes(query.sort as EntrySort) ? query.sort as EntrySort : 'value';
  const locale = query.locale === 'de' ? 'de' : 'en';
  // Nur lesend (#102): keine Schreibsperre für eine Seite des Bestands.
  return collectionRead(ctx, scoped => {
    const summary = collectionValueSync(scoped, { kind: query.kind, gameId: query.gameId, folderId: query.folderId }, opts);
    const shown = (query.currencies ?? accountCurrenciesSync(scoped)).filter(c => summary.byCurrency[c]);
    const currencies = shown.length ? shown : [BASE_CURRENCY];
    const valued = new Map(currencies.map(c => [c, new Map(summary.byCurrency[c].entries.map(e => [e.id, e]))]));
    const manifests = new Map(gameModules().map(g => [g.manifest.id, g.manifest]));
    const raw = rawRows(scoped, query);
    const origins = openings(scoped, raw.flatMap(r => (r.entry.openedFromEntryId ? [r.entry.openedFromEntryId] : [])));
    const rows = raw.map(({ entry, item, own, set, gameId, kind, enabled }): EntryRow => {
      const manifest = manifests.get(gameId);
      const costMinor = entry.purchaseMinor === null ? null : entry.purchaseMinor * entry.quantity;
      const values = currencies.map((currency): EntryValue => {
        const value: ValuedEntry | undefined = enabled ? valued.get(currency)!.get(entry.id) : undefined;
        const valueMinor = value?.minor ?? null;
        return { currency, basis: value?.basis ?? 'none', valueMinor,
          differenceMinor: valueMinor !== null && costMinor !== null && entry.purchaseCurrency === currency ? valueMinor - costMinor : null,
          held: value?.held ?? false, rawMinor: value?.rawMinor ?? null, countedMinor: value?.countedMinor ?? null,
          source: value?.source ?? null, attribution: value?.attribution ?? null, priceDay: value?.priceDay ?? null, hints: value?.hints ?? [], ...(value?.discount && { discount: value.discount }) };
      });
      const { currency: _sortCurrency, ...first } = values[0]; void _sortCurrency;
      const variant = manifest?.variants.find(v => v.id === entry.variant);
      return {
        id: entry.id, kind, gameId, gameName: manifest?.names ?? { de: gameId, en: gameId }, gameEnabled: !!enabled && !!manifest,
        itemId: entry.itemId, ownProductId: entry.ownProductId, own: !!entry.ownProductId, reviewHeld: !!own?.reviewHeldAt, retired: item?.status === 'retired',
        name: item ? { en: item.nameEn, de: item.nameDe } : { en: own?.name ?? '', de: null },
        set: set ? { id: set.id, code: set.code, nameEn: set.nameEn, nameDe: set.nameDe, releaseDate: set.releaseDate } : null,
        number: item?.number ?? own?.number ?? null, category: item?.category ?? own?.category ?? null,
        variant: entry.variant, variantName: variant?.names ?? null,
        languages: item?.languages?.length ? item.languages : own?.languages?.length ? own.languages : manifest?.languages ?? [],
        variants: (item?.variants ?? own?.variants ?? []).map(id => ({ id, names: manifest?.variants.find(v => v.id === id)?.names ?? { de: id, en: id } })),
        language: entry.language, condition: entry.condition, quantity: entry.quantity, folderId: entry.folderId, note: entry.note,
        purchaseMinor: entry.purchaseMinor, purchaseCurrency: entry.purchaseCurrency, purchaseDate: entry.purchaseDate, costMinor, values, ...first,
        status: entry.status, statusAt: entry.statusAt, purchaseManual: entry.purchaseManual,
        openedFrom: entry.openedFromEntryId ? origins.get(entry.openedFromEntryId) ?? null : null,
        sale: entry.status === 'sold' ? (({ revenueMinor, costMinor: cost, profitMinor }) => ({ priceMinor: entry.saleMinor, currency: entry.saleCurrency, feesMinor: entry.saleFeesMinor,
          platform: entry.salePlatform, revenueMinor, costMinor: cost, profitMinor }))(saleResult(entry)) : null,
        grade: entry.gradeCompany !== null && entry.gradeLabel !== null ? { company: entry.gradeCompany, label: entry.gradeLabel, cert: entry.gradeCert } : null,
      };
    });
    const words = collator(locale);
    const name = (row: EntryRow) => (locale === 'de' ? row.name.de ?? row.name.en : row.name.en);
    const byName = (a: EntryRow, b: EntryRow) => words.compare(name(a), name(b)) || a.id.localeCompare(b.id);
    const compare: Record<EntrySort, (a: EntryRow, b: EntryRow) => number> = {
      name: byName,
      number: (a, b) => words.compare(a.set?.code ?? '', b.set?.code ?? '') || words.compare(a.number ?? '', b.number ?? '') || byName(a, b),
      // Ohne Set und ohne Datum zuletzt; gleiche Sets bleiben über die ID beisammen.
      set: (a, b) => Number(!a.set) - Number(!b.set) || Number(!a.set?.releaseDate) - Number(!b.set?.releaseDate) || (b.set?.releaseDate ?? '').localeCompare(a.set?.releaseDate ?? '')
        || words.compare(a.set?.code ?? '', b.set?.code ?? '') || (a.set?.id ?? '').localeCompare(b.set?.id ?? '') || words.compare(a.number ?? '', b.number ?? '') || byName(a, b),
      value: (a, b) => desc(a.valueMinor, b.valueMinor) || byName(a, b),
      difference: (a, b) => desc(a.differenceMinor, b.differenceMinor) || byName(a, b),
    };
    rows.sort(compare[sort]);
    const pages = Math.max(1, Math.ceil(rows.length / ENTRY_PAGE_SIZE));
    const page = Math.min(pages, Math.max(1, Math.trunc(Number(query.page)) || 1));
    return { value: summary, rows: rows.slice((page - 1) * ENTRY_PAGE_SIZE, page * ENTRY_PAGE_SIZE), total: rows.length, page, pages, pageSize: ENTRY_PAGE_SIZE, sort };
  });
}

/** Anzahl der aktiven Posten gesamt und je Ordner (`''` = ohne Ordner), über alle Spiele; dazu das Archiv (Spec Öffnen §5: „n geöffnet“). */
export async function entryCounts(ctx: UserContext): Promise<{ total: number; byFolder: Record<string, number>; archived: { opened: number; sold: number } }> {
  const rows = database(ctx).select({ folderId: collectionEntry.folderId, status: collectionEntry.status, count: sql<number>`count(*)` }).from(collectionEntry)
    .where(eq(collectionEntry.userId, ctx.userId)).groupBy(collectionEntry.folderId, collectionEntry.status).all();
  const active = rows.filter(r => r.status === 'active'); const archived = (status: string) => rows.filter(r => r.status === status).reduce((sum, r) => sum + r.count, 0);
  const byFolder: Record<string, number> = {}; for (const r of active) byFolder[r.folderId ?? ''] = (byFolder[r.folderId ?? ''] ?? 0) + r.count;
  return { total: active.reduce((sum, r) => sum + r.count, 0), byFolder, archived: { opened: archived('opened'), sold: archived('sold') } };
}

/** Bestellte Posten für die Kachel „Bestellt“ (Spec Bestellt §2): Stück gesamt, Summe der Kaufpreise je Währung, Stück ohne Preis. */
export type OrderedSummary = { pieces: number; withoutPrice: number; byCurrency: Record<string, number> };
export async function orderedSummary(ctx: UserContext): Promise<OrderedSummary> {
  const summary: OrderedSummary = { pieces: 0, withoutPrice: 0, byCurrency: {} };
  for (const row of database(ctx).select({ quantity: collectionEntry.quantity, minor: collectionEntry.purchaseMinor, currency: collectionEntry.purchaseCurrency }).from(collectionEntry)
    .where(and(eq(collectionEntry.userId, ctx.userId), eq(collectionEntry.status, 'ordered'))).all()) {
    summary.pieces += row.quantity;
    if (row.minor === null) summary.withoutPrice += row.quantity;
    else summary.byCurrency[row.currency] = (summary.byCurrency[row.currency] ?? 0) + row.minor * row.quantity;
  }
  return summary;
}

/** Verkäufe einer Währung (Spec Verkaufen §2): Erlös der Verkäufe mit Preis, Gewinn gesamt und im laufenden Jahr; `null` ohne einen Gewinn. */
export type SalesPart = { sales: number; revenueMinor: number; profitMinor: number | null; profitYearMinor: number | null };
export type SalesSummary = { year: string; sales: number; withoutPrice: number; withoutProfit: number; byCurrency: Record<string, SalesPart> };

/**
 * Verkäufe des Kontos für die Kachel „Verkäufe“ (Spec Verkaufen §2): je Verkaufswährung, nie über Währungen addiert. `withoutPrice`:
 * Verkäufe ohne Preis (importiert); `withoutProfit`: mit Preis, aber ohne Einstand oder in anderer Währung. Das Jahr nach `TZ`.
 */
export async function salesSummary(ctx: UserContext, opts: { today?: string } = {}): Promise<SalesSummary> {
  const year = (opts.today ?? calendarDay(new Date(), collectionConfig().timezone)).slice(0, 4);
  const rows = database(ctx).select().from(collectionEntry).where(and(eq(collectionEntry.userId, ctx.userId), eq(collectionEntry.status, 'sold'))).all();
  const summary: SalesSummary = { year, sales: rows.length, withoutPrice: 0, withoutProfit: 0, byCurrency: {} };
  for (const row of rows) {
    const result = saleResult(row);
    if (result.revenueMinor === null || result.currency === null) { summary.withoutPrice++; continue; }
    const part = summary.byCurrency[result.currency] ??= { sales: 0, revenueMinor: 0, profitMinor: null, profitYearMinor: null };
    part.sales++; part.revenueMinor += result.revenueMinor;
    if (result.profitMinor === null) { summary.withoutProfit++; continue; }
    part.profitMinor = (part.profitMinor ?? 0) + result.profitMinor;
    if (row.statusAt?.startsWith(`${year}-`)) part.profitYearMinor = (part.profitYearMinor ?? 0) + result.profitMinor;
  }
  return summary;
}

export type MonthSales = { sales: number; withoutPrice: number; withoutProfit: number; byCurrency: Record<string, { sales: number; revenueMinor: number; profitMinor: number | null }> };
/** Verkäufe eines Monats (Spec Rückblick §4) nach `status_at`, Regeln wie `salesSummary`: je Verkaufswährung, Gewinn nur bei gleicher Währung und bekanntem Einstand. */
export function monthSales(ctx: UserContext, month: string): MonthSales {
  const rows = database(ctx).select().from(collectionEntry).where(and(eq(collectionEntry.userId, ctx.userId), eq(collectionEntry.status, 'sold'), sql`substr(${collectionEntry.statusAt}, 1, 7) = ${month}`)).all();
  const summary: MonthSales = { sales: rows.length, withoutPrice: 0, withoutProfit: 0, byCurrency: {} };
  for (const row of rows) {
    const result = saleResult(row);
    if (result.revenueMinor === null || result.currency === null) { summary.withoutPrice++; continue; }
    const part = summary.byCurrency[result.currency] ??= { sales: 0, revenueMinor: 0, profitMinor: null };
    part.sales++; part.revenueMinor += result.revenueMinor;
    if (result.profitMinor === null) summary.withoutProfit++;
    else part.profitMinor = (part.profitMinor ?? 0) + result.profitMinor;
  }
  return summary;
}
/** Zahl der aktiven Posten, deren Besitz in diesem Monat begann (`owned_since`, Monat in `timezone`); ohne Betrag. */
export function newEntriesInMonth(ctx: UserContext, month: string, timezone: string): number {
  return database(ctx).select({ ownedSince: collectionEntry.ownedSince }).from(collectionEntry).where(and(eq(collectionEntry.userId, ctx.userId), eq(collectionEntry.status, 'active'))).all()
    .filter(row => calendarDay(new Date(row.ownedSince), timezone).startsWith(`${month}-`)).length;
}

export type SearchHit = {
  id: string; kind: 'card' | 'sealed'; gameId: string; name: { en: string; de: string | null }; category: string | null;
  set: { id: string; code: string; nameEn: string; nameDe: string | null } | null; number: string | null; languages: string[] | null; own: boolean;
};
const SEARCH_LIMIT = 20;

/** Katalog eines eingeschalteten Spiels und die eigenen privaten Produkte des Kontos, eigene markiert (Plan M5, B1). */
export async function searchCatalogAndOwn(ctx: UserContext, query: { gameId: string; query: string; kind: 'card' | 'sealed' }): Promise<SearchHit[]> {
  const needle = normalizeSearch(String(query.query ?? '').trim()).slice(0, 100);
  if (!needle) return [];
  const db = database(ctx);
  if (!db.select().from(catalogGame).where(and(eq(catalogGame.id, query.gameId), eq(catalogGame.enabled, true))).get()) return [];
  const pattern = `%${needle.replace(/[\\%_]/g, c => `\\${c}`)}%`;
  const set = (row: typeof catalogSet.$inferSelect | null) => (row ? { id: row.id, code: row.code, nameEn: row.nameEn, nameDe: row.nameDe } : null);
  const catalog = db.select({ item: catalogItem, set: catalogSet }).from(catalogItem).leftJoin(catalogSet, eq(catalogSet.id, catalogItem.setId))
    .where(and(eq(catalogItem.gameId, query.gameId), eq(catalogItem.kind, query.kind), eq(catalogItem.status, 'active'), sql`${catalogItem.nameSearch} like ${pattern} escape '\\'`))
    .orderBy(catalogItem.nameEn, catalogItem.id).limit(SEARCH_LIMIT).all()
    .map(({ item, set: s }): SearchHit => ({ id: item.id, kind: item.kind, gameId: item.gameId, name: { en: item.nameEn, de: item.nameDe }, category: item.category,
      set: set(s), number: item.number, languages: item.languages, own: false }));
  const own = db.select({ own: ownProduct, set: catalogSet }).from(ownProduct).leftJoin(catalogSet, eq(catalogSet.id, ownProduct.setId))
    .where(and(eq(ownProduct.userId, ctx.userId), eq(ownProduct.gameId, query.gameId), eq(ownProduct.kind, query.kind), eq(ownProduct.state, 'private')))
    .orderBy(ownProduct.name, ownProduct.id).all()
    .filter(({ own: p }) => normalizeSearch(p.name).includes(needle)).slice(0, SEARCH_LIMIT)
    .map(({ own: p, set: s }): SearchHit => ({ id: p.id, kind: p.kind, gameId: p.gameId, name: { en: p.name, de: null }, category: p.category,
      set: set(s), number: p.number, languages: p.languages, own: true }));
  return [...catalog, ...own];
}

export type OwnEntryHit = {
  id: string; kind: 'card' | 'sealed'; gameId: string; name: { en: string; de: string | null };
  set: { code: string; nameEn: string; nameDe: string | null } | null; number: string | null;
  quantity: number; language: string; condition: string; own: boolean;
};

/**
 * Suche im eigenen Bestand (Spec §8.1, Entscheid Orchestrator 23.10.2026): Posten des Kontos in eingeschalteten Spielen, deren
 * Name, Set (Code oder Name) oder Nummer alle Wörter der Anfrage enthalten; höchstens 20. Nie fremde Posten, kein Netzabruf.
 */
export async function searchOwnEntries(ctx: UserContext, query: string): Promise<OwnEntryHit[]> {
  const words = normalizeSearch(String(query ?? '').trim()).slice(0, 100).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const rows = database(ctx).select({ entry: collectionEntry, item: catalogItem, own: ownProduct, set: catalogSet, gameId: objectGame, kind: objectKind })
    .from(collectionEntry)
    .leftJoin(catalogItem, eq(catalogItem.id, collectionEntry.itemId))
    .leftJoin(ownProduct, and(eq(ownProduct.id, collectionEntry.ownProductId), eq(ownProduct.userId, ctx.userId)))
    .leftJoin(catalogSet, eq(catalogSet.id, sql`coalesce(${catalogItem.setId}, ${ownProduct.setId})`))
    .innerJoin(catalogGame, and(eq(catalogGame.id, objectGame), eq(catalogGame.enabled, true)))
    .where(and(eq(collectionEntry.userId, ctx.userId), eq(collectionEntry.status, 'active'))).orderBy(collectionEntry.createdAt, collectionEntry.id).all();
  const hits: OwnEntryHit[] = [];
  for (const { entry, item, own, set, gameId, kind } of rows) {
    if (!item && !own) continue;
    const name = item ? { en: item.nameEn, de: item.nameDe } : { en: own!.name, de: null };
    const number = item?.number ?? own?.number ?? null;
    const text = normalizeSearch([name.en, name.de, set?.code, set?.nameEn, set?.nameDe, number].filter(Boolean).join(' '));
    if (!words.every(word => text.includes(word))) continue;
    hits.push({ id: entry.id, kind, gameId, name, set: set ? { code: set.code, nameEn: set.nameEn, nameDe: set.nameDe } : null, number,
      quantity: entry.quantity, language: entry.language, condition: entry.condition, own: !!entry.ownProductId });
    if (hits.length === SEARCH_LIMIT) break;
  }
  return hits;
}
