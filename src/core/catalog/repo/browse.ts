import { and, asc, desc, eq, inArray, isNull, sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import type { UserContext } from '../../auth/types';
import type { Db } from '../../db/client';
import { catalogGame, catalogItem, catalogPackageState, catalogSet, catalogSetAlias, catalogSetImport } from '../../db/schema/catalog';
import { collectionEntry, wishlistItem } from '../../db/schema/collection';
import { collectionTransaction } from '../../collection/transaction';
import { gameModules } from '../../modules/games';
import { accountCurrenciesSync, availableCurrencies, BASE_CURRENCY } from '../../pricing/currency';
import { admittedCatalogUnitsSync, catalogSortValuesSync, type AdmittedUnit } from '../../pricing/value';
import { getRuntime } from '../../runtime';
import { resolveCatalogIdSync } from '../ids';
import { numberOrder } from '../number-order';
import { normalizeSearch } from '../records';
import { setAddress, setAddressSuffix } from '../set-address';

// Katalog-Ansicht (Nachtrag 2026-10-23): alle Sets, Karten und Sealed-Produkte der eingeschalteten Spiele mit dem
// eigenen Stand des Kontos. Filter, Sortierung und Gesamtzahl stehen in SQL vor der Seitenauswahl; eigene Zahlen kommen
// ausschließlich aus `collection_entry` des Kontos. Nicht im Katalog: `retired`, Alias-Quellobjekte, eigene Produkte.
export const CATALOG_PAGE_SIZE = 50;
export const CATALOG_FILTERS = ['all', 'missing', 'owned'] as const;
export type CatalogFilter = (typeof CATALOG_FILTERS)[number];
export type SortDir = 'asc' | 'desc';
export type CardSort = 'number' | 'name' | 'value';
/** Karten eines Spiels über alle Sets (Spec Karten §1): Set und Nummer (neuestes Set zuerst), Name oder Wert. */
export type GameCardSort = 'set' | 'name' | 'value';
export type ProductSort = 'date' | 'name' | 'value';
/**
 * Standardrichtung je Schlüssel (Spec TCG-27 §2): Nummer, Name und Set aufsteigend (Set: neuestes zuerst), Datum und Wert höchster
 * bzw. neuester zuerst. Die andere Richtung dreht die ganze Reihenfolge um; „ohne Datum“ bleibt am Ende.
 */
export const DEFAULT_DIR: Record<CardSort | GameCardSort | ProductSort, SortDir> = { number: 'asc', name: 'asc', set: 'asc', date: 'desc', value: 'desc' };
export type Page<T> = { rows: T[]; total: number; page: number; pages: number; pageSize: number };
type Names = { de: string; en: string };
type Locale = 'de' | 'en';
/** `ownedVariants`: Varianten der Karte, die das Konto aktiv besitzt, in der Reihenfolge von `variants` (Marken, Master-Set). */
export type CatalogCard = { wished: boolean; id: string; number: string | null; nameEn: string; nameDe: string | null; rarity: string | null; variants: string[]; ownedVariants: string[]; languages: string[] | null; owned: number };
export type CardSetRef = { id: string; code: string; nameEn: string; nameDe: string | null };
/** Karte der Spielliste: wie im Set, dazu das Set, sonst wären gleiche Namen und Nummern verschiedener Sets nicht zu unterscheiden. */
export type CatalogGameCard = CatalogCard & { set: CardSetRef };
export type CatalogProduct = { wished: boolean; id: string; nameEn: string; nameDe: string | null; category: string | null; set: { id: string; code: string; nameEn: string; nameDe: string | null } | null;
  languages: string[] | null; editionNote: string | null; releaseDate: string | null; owned: number };
export type CatalogSetRow = { id: string; code: string; nameEn: string; nameDe: string | null; releaseDate: string | null; cards: number; owned: number; partial: boolean };
export type CatalogGameTile = { id: string; kind: 'full' | 'sealed'; names: Names; sets: number; products: number; cards: { total: number; owned: number }; ownedProducts: number };

const ID = /^(?:l_)?[0-7][0-9A-HJKMNP-TV-Z]{25}$/;
const functions = new WeakSet<object>();
function database(ctx: UserContext): Db {
  const db = ctx.db ?? getRuntime().db;
  // Natürliche Nummernsortierung und Suchnormalisierung als deterministische SQL-Funktionen, einmal je Verbindung.
  if (!functions.has(db.$client)) {
    db.$client.function('pb_number_order', { deterministic: true }, (n: unknown) => numberOrder(typeof n === 'string' ? n : null));
    db.$client.function('pb_normalize', { deterministic: true }, (v: unknown) => (typeof v === 'string' ? normalizeSearch(v) : null));
    functions.add(db.$client);
  }
  return db;
}
const enabled = (db: Db, gameId: string) => !!db.select({ id: catalogGame.id }).from(catalogGame).where(and(eq(catalogGame.id, gameId), eq(catalogGame.enabled, true))).get();
const visible = sql`${catalogItem.status} = 'active' AND NOT EXISTS (SELECT 1 FROM catalog_alias a WHERE a.old_id = catalog_item.id)`;
const ownedBy = (ctx: UserContext) => sql`EXISTS (SELECT 1 FROM ${collectionEntry} e WHERE e.user_id = ${ctx.userId} AND e.status = 'active' AND e.item_id = catalog_item.id)`;
// Schalter Wunschliste (Spec Wunschliste §1): irgendein Wunsch des Kontos zu diesem Objekt.
const wished = (ctx: UserContext) => sql<number>`EXISTS (SELECT 1 FROM ${wishlistItem} w WHERE w.user_id = ${ctx.userId} AND w.item_id = catalog_item.id)`;
const pieces = (ctx: UserContext) => sql<number>`coalesce((SELECT sum(e.quantity) FROM ${collectionEntry} e WHERE e.user_id = ${ctx.userId} AND e.status = 'active' AND e.item_id = catalog_item.id), 0)`;
// Eigene aktive Varianten eines Objekts als JSON-Liste; Posten ohne Variante (Sealed) als ''.
const ownVariants = (ctx: UserContext) => sql<string>`(SELECT json_group_array(DISTINCT coalesce(e.variant, '')) FROM ${collectionEntry} e WHERE e.user_id = ${ctx.userId} AND e.status = 'active' AND e.item_id = catalog_item.id)`;
// Master-Set (Spec Set-Fortschritt A2b): mindestens eine Variante der Karte ohne eigenen aktiven Posten.
const missingVariant = (ctx: UserContext) => sql`EXISTS (SELECT 1 FROM json_each(coalesce(catalog_item.variants, '[]')) v WHERE NOT EXISTS (SELECT 1 FROM ${collectionEntry} e
  WHERE e.user_id = ${ctx.userId} AND e.status = 'active' AND e.item_id = catalog_item.id AND e.variant = v.value))`;
const literal = (q: string) => `%${normalizeSearch(q.trim()).slice(0, 100).replace(/[\\%_]/g, c => `\\${c}`)}%`;
const filterBy = (ctx: UserContext, filter: CatalogFilter | undefined, master = false): SQL | undefined =>
  filter === 'missing' ? (master ? missingVariant(ctx) : sql`NOT ${ownedBy(ctx)}`) : filter === 'owned' ? ownedBy(ctx) : undefined;
const nameMatch = (q: string | undefined): SQL | undefined => (q?.trim() ? sql`${catalogItem.nameSearch} LIKE ${literal(q)} ESCAPE '\\'` : undefined);
const displayName = (locale: Locale | undefined) => (locale === 'de' ? sql`lower(coalesce(${catalogItem.nameDe}, ${catalogItem.nameEn}))` : sql`lower(${catalogItem.nameEn})`);
const numberOrderSql = sql`pb_number_order(coalesce(${catalogItem.number}, ${catalogItem.numberKey}))`;
// Ein Ausdruck in Standardrichtung (`reverse` false) oder umgekehrt.
const ordered = (expr: SQLWrapper, reverse: boolean, standard: 'asc' | 'desc' = 'asc'): SQL => ((standard === 'desc') !== reverse ? sql`${expr} DESC` : sql`${expr} ASC`);
const reversed = (sort: keyof typeof DEFAULT_DIR, dir: SortDir | undefined) => dir !== undefined && dir !== DEFAULT_DIR[sort];
/**
 * Wert-Sortierung und Mindestwert (Spec TCG-27 §2, §2b) über alle passenden IDs `ids` (bei Wert in Standardsortierung der Liste, sonst
 * in der gewählten): Sortierwert ist der höchste angezeigte Preis in der ersten Kontowährung (`catalogSortValuesSync`). Wert ordnet stabil
 * nur nach ihm, ohne Preis in beiden Richtungen am Ende, nie als 0; `minValue` (Minor) behält nur Objekte mit Wert ≥ `minValue`.
 */
function byValue(ctx: UserContext, ids: string[], query: { sort: string; dir?: SortDir; minValue?: number }): string[] {
  const values = catalogSortValuesSync(ctx, ids, accountCurrenciesSync(ctx)[0] ?? BASE_CURRENCY);
  const kept = query.minValue === undefined ? ids : ids.filter(id => (values.get(id) ?? -1) >= query.minValue!);
  if (query.sort !== 'value') return kept;
  const sign = (query.dir ?? DEFAULT_DIR.value) === 'asc' ? 1 : -1;
  const priced = kept.filter(id => values.has(id)).sort((a, b) => sign * (values.get(a)! - values.get(b)!));
  return [...priced, ...kept.filter(id => !values.has(id))];
}
// Mindestwert nur als ganze, nicht negative Minor-Zahl; alles andere wirkt nicht.
const minimum = (minValue: number | undefined) => (minValue !== undefined && Number.isSafeInteger(minValue) && minValue >= 0 ? minValue : undefined);
function pagedIds<T>(ids: string[], page: number | undefined, details: (ids: string[]) => T[]): Page<T> {
  return paged(ids.length, page, offset => details(ids.slice(offset, offset + CATALOG_PAGE_SIZE)));
}
function paged<T>(total: number, page: number | undefined, read: (offset: number) => T[]): Page<T> {
  const pages = Math.max(1, Math.ceil(total / CATALOG_PAGE_SIZE));
  const current = Math.min(pages, Math.max(1, Math.trunc(Number(page)) || 1));
  return { rows: total ? read((current - 1) * CATALOG_PAGE_SIZE) : [], total, page: current, pages, pageSize: CATALOG_PAGE_SIZE };
}
const empty = <T>(): Page<T> => ({ rows: [], total: 0, page: 1, pages: 1, pageSize: CATALOG_PAGE_SIZE });
const count = (db: Db, where: SQL | undefined) => db.select({ n: sql<number>`count(*)` }).from(catalogItem).where(where).get()!.n;
// Unterabfragen nennen Spalten voll qualifiziert: Drizzle lässt den Tabellennamen in Auswahlspalten weg.
// Ein Set gilt als unvollständig geladen, solange sein Quellenabgleich offen ist (lokale ID) oder ein Paket noch eingelesen wird.
const partialSql = sql<number>`(catalog_set_import.status = 'partial' AND (catalog_set.id LIKE 'l\\_%' ESCAPE '\\' OR catalog_package_state.status = 'importing'))`;

/** Kacheln der eingeschalteten Spiele: Zahl der Sets und Produkte, eigene verschiedene Karten und Produkte. Spielseiten zählen nur ihr Spiel. */
export function catalogGames(ctx: UserContext, gameId?: string): CatalogGameTile[] {
  const db = database(ctx);
  const on = new Set(db.select({ id: catalogGame.id }).from(catalogGame).where(eq(catalogGame.enabled, true)).all().map(g => g.id));
  const modules = gameModules().filter(g => on.has(g.manifest.id) && (gameId === undefined || g.manifest.id === gameId));
  if (!modules.length) return [];
  const ids = modules.map(g => g.manifest.id);
  const items = db.select({ gameId: catalogItem.gameId, kind: catalogItem.kind, total: sql<number>`count(*)`, owned: sql<number>`sum(${ownedBy(ctx)})` }).from(catalogItem)
    .where(and(inArray(catalogItem.gameId, ids), visible)).groupBy(catalogItem.gameId, catalogItem.kind).all();
  const sets = db.select({ gameId: catalogSet.gameId, n: sql<number>`count(*)` }).from(catalogSet)
    .where(and(inArray(catalogSet.gameId, ids), sql`NOT EXISTS (SELECT 1 FROM catalog_set_alias a WHERE a.old_id = catalog_set.id)`)).groupBy(catalogSet.gameId).all();
  return modules.map(({ manifest }) => {
    const of = (kind: 'card' | 'sealed') => items.find(r => r.gameId === manifest.id && r.kind === kind);
    return { id: manifest.id, kind: manifest.kind, names: manifest.names, sets: sets.find(s => s.gameId === manifest.id)?.n ?? 0, products: of('sealed')?.total ?? 0,
      cards: { total: of('card')?.total ?? 0, owned: of('card')?.owned ?? 0 }, ownedProducts: of('sealed')?.owned ?? 0 };
  });
}

/** Sets eines Spiels, neueste zuerst (ohne Datum am Ende), mit Kartenfortschritt; `q` trifft Code, Name oder Jahr. */
export function catalogSets(ctx: UserContext, query: { gameId: string; q?: string; page?: number }): Page<CatalogSetRow> {
  const db = database(ctx);
  if (!enabled(db, query.gameId)) return empty();
  const q = query.q?.trim().slice(0, 100);
  // Code und Namen über dieselbe Normalisierung wie das Suchfeld der Objekte (Unicode, ohne Akzente), in SQL vor der Seitenauswahl.
  const where = and(eq(catalogSet.gameId, query.gameId), sql`NOT EXISTS (SELECT 1 FROM catalog_set_alias a WHERE a.old_id = catalog_set.id)`,
    q ? sql`(pb_normalize(catalog_set.code || ' ' || catalog_set.name_en || ' ' || coalesce(catalog_set.name_de, '')) LIKE ${literal(q)} ESCAPE '\\' OR ${catalogSet.releaseDate} LIKE ${`${q.replace(/[\\%_]/g, c => `\\${c}`)}%`} ESCAPE '\\')` : undefined);
  const total = db.select({ n: sql<number>`count(*)` }).from(catalogSet).where(where).get()!.n;
  return paged(total, query.page, offset => {
    const sets = db.select({ set: catalogSet, partial: partialSql }).from(catalogSet)
      .leftJoin(catalogSetImport, eq(catalogSetImport.setId, catalogSet.id)).leftJoin(catalogPackageState, eq(catalogPackageState.gameId, catalogSet.gameId))
      .where(where).orderBy(sql`${catalogSet.releaseDate} IS NULL`, sql`${catalogSet.releaseDate} DESC`, asc(catalogSet.code), asc(catalogSet.id))
      .limit(CATALOG_PAGE_SIZE).offset(offset).all();
    const ids = sets.map(s => s.set.id);
    const counts = ids.length ? db.select({ setId: catalogItem.setId, cards: sql<number>`count(*)`, owned: sql<number>`sum(${ownedBy(ctx)})` }).from(catalogItem)
      .where(and(inArray(catalogItem.setId, ids), eq(catalogItem.kind, 'card'), visible)).groupBy(catalogItem.setId).all() : [];
    return sets.map(({ set, partial }) => {
      const c = counts.find(r => r.setId === set.id);
      return { id: set.id, code: set.code, nameEn: set.nameEn, nameDe: set.nameDe, releaseDate: set.releaseDate, cards: c?.cards ?? 0, owned: c?.owned ?? 0, partial: !!partial };
    });
  });
}

export type CalendarSet = { id: string; gameId: string; code: string; nameEn: string; nameDe: string | null; releaseDate: string; cards: number };
const RECENT_DAYS = 60;
/**
 * Release-Kalender (Spec Kalender §2): „Demnächst“ ab `today` aufsteigend, „Zuletzt“ die letzten 60 Tage absteigend, nur eingeschaltete Spiele und
 * Sets mit Datum. `today` ist der Kalendertag der Instanz (`today()`), der Vergleich läuft auf dem Text JJJJ-MM-TT.
 */
export function catalogCalendar(ctx: UserContext, query: { today: string; gameId?: string }): { upcoming: CalendarSet[]; recent: CalendarSet[] } {
  const db = database(ctx);
  const from = new Date(Date.parse(`${query.today}T00:00:00Z`) - RECENT_DAYS * 86_400_000).toISOString().slice(0, 10);
  const rows = db.select({ id: catalogSet.id, gameId: catalogSet.gameId, code: catalogSet.code, nameEn: catalogSet.nameEn, nameDe: catalogSet.nameDe, releaseDate: catalogSet.releaseDate,
    cards: sql<number>`(SELECT count(*) FROM catalog_item WHERE catalog_item.set_id = catalog_set.id AND catalog_item.kind = 'card' AND catalog_item.status = 'active' AND NOT EXISTS (SELECT 1 FROM catalog_alias a WHERE a.old_id = catalog_item.id))` })
    .from(catalogSet).innerJoin(catalogGame, and(eq(catalogGame.id, catalogSet.gameId), eq(catalogGame.enabled, true)))
    .where(and(query.gameId ? eq(catalogSet.gameId, query.gameId) : undefined, sql`${catalogSet.releaseDate} >= ${from}`, sql`NOT EXISTS (SELECT 1 FROM catalog_set_alias a WHERE a.old_id = catalog_set.id)`))
    .orderBy(sql`${catalogSet.releaseDate}`, asc(catalogSet.code)).all() as CalendarSet[];
  return { upcoming: rows.filter(r => r.releaseDate >= query.today), recent: rows.filter(r => r.releaseDate < query.today).reverse() };
}

/**
 * Adresse eines Sets: `<setId>` oder `<setId>-<zusatz>`; nur die ID zählt, über höchstens fünf Alias-Schritte. Das Set muss
 * zum Spiel gehören und das Spiel eingeschaltet sein, sonst `null` (404). `redirect`: Alias oder abweichender Zusatz.
 */
export function resolveCatalogSet(ctx: UserContext, gameId: string, param: string): { set: typeof catalogSet.$inferSelect; canonical: string; redirect: boolean } | null {
  const db = database(ctx);
  const dash = param.indexOf('-'); const id = dash < 0 ? param : param.slice(0, dash); const suffix = dash < 0 ? null : param.slice(dash + 1);
  if (!ID.test(id) || !enabled(db, gameId)) return null;
  const resolved = resolveCatalogIdSync(db, id, 'set'); if (!resolved) return null;
  const set = db.select().from(catalogSet).where(eq(catalogSet.id, resolved)).get();
  if (!set || set.gameId !== gameId || db.select().from(catalogSetAlias).where(eq(catalogSetAlias.oldId, set.id)).get()) return null;
  return { set, canonical: setAddress(set), redirect: resolved !== id || (suffix !== null && suffix !== setAddressSuffix(set)) };
}

/**
 * Karten eines Sets mit eigener Stückzahl; Filter, Suche und Sortierung in SQL, dazu der Kartenfortschritt des Sets. `master`: der
 * Filter „fehlend“ gilt je Variante (Karten mit mindestens einer fehlenden Variante, Spec Set-Fortschritt A2a).
 */
export function catalogCards(ctx: UserContext, query: { gameId: string; setId: string; sort?: CardSort; dir?: SortDir; /** Mindestwert in Minor (Spec TCG-27 §2b). */ minValue?: number; filter?: CatalogFilter; master?: boolean; q?: string; page?: number; locale?: Locale }): Page<CatalogCard> & { set: { cards: number; owned: number; partial: boolean } } {
  const db = database(ctx);
  const set = enabled(db, query.gameId) ? db.select({ id: catalogSet.id, partial: partialSql }).from(catalogSet).leftJoin(catalogSetImport, eq(catalogSetImport.setId, catalogSet.id))
    .leftJoin(catalogPackageState, eq(catalogPackageState.gameId, catalogSet.gameId)).where(and(eq(catalogSet.id, query.setId), eq(catalogSet.gameId, query.gameId))).get() : undefined;
  if (!set) return { ...empty(), set: { cards: 0, owned: 0, partial: false } };
  const base = setCards(query.gameId, set.id);
  const stats = db.select({ cards: sql<number>`count(*)`, owned: sql<number>`coalesce(sum(${ownedBy(ctx)}), 0)` }).from(catalogItem).where(base).get()!;
  const where = and(base, filterBy(ctx, query.filter, query.master), nameMatch(query.q));
  const sort = query.sort === 'name' || query.sort === 'value' ? query.sort : 'number';
  const reverse = reversed(sort, query.dir);
  const order = sort === 'name' ? [ordered(displayName(query.locale), reverse), ordered(catalogItem.id, reverse)] : [ordered(numberOrderSql, reverse), ordered(catalogItem.id, reverse)];
  const details = (ids: string[]) => cardDetails(ctx, db, ids);
  const minValue = minimum(query.minValue);
  const page = sort === 'value' || minValue !== undefined
    ? pagedIds(byValue(ctx, db.select({ id: catalogItem.id }).from(catalogItem).where(where).orderBy(...(sort === 'value' ? [numberOrderSql, asc(catalogItem.id)] : order)).all().map(r => r.id),
      { sort, dir: query.dir, minValue }), query.page, details)
    : paged(count(db, where), query.page, offset => details(db.select({ id: catalogItem.id }).from(catalogItem).where(where).orderBy(...order).limit(CATALOG_PAGE_SIZE).offset(offset).all().map(r => r.id)));
  return { ...page, set: { cards: stats.cards, owned: stats.owned, partial: !!set.partial } };
}
const setCards = (gameId: string, setId: string) => and(eq(catalogItem.gameId, gameId), eq(catalogItem.setId, setId), eq(catalogItem.kind, 'card'), visible);
/** Kartenfortschritt eines Sets wie `catalogCards(...).set`, ohne die Liste: für den Kopf der Set-Seite, der vor der Liste erscheint. */
export function catalogSetStats(ctx: UserContext, gameId: string, setId: string): { cards: number; owned: number; partial: boolean } {
  const db = database(ctx);
  const set = enabled(db, gameId) ? db.select({ id: catalogSet.id, partial: partialSql }).from(catalogSet).leftJoin(catalogSetImport, eq(catalogSetImport.setId, catalogSet.id))
    .leftJoin(catalogPackageState, eq(catalogPackageState.gameId, catalogSet.gameId)).where(and(eq(catalogSet.id, setId), eq(catalogSet.gameId, gameId))).get() : undefined;
  if (!set) return { cards: 0, owned: 0, partial: false };
  const stats = db.select({ cards: sql<number>`count(*)`, owned: sql<number>`coalesce(sum(${ownedBy(ctx)}), 0)` }).from(catalogItem).where(setCards(gameId, set.id)).get()!;
  return { cards: stats.cards, owned: stats.owned, partial: !!set.partial };
}
// Angaben der Karten einer Seite in der Reihenfolge von `ids`; eigene Zahlen nur aus den Posten des Kontos.
function cardDetails(ctx: UserContext, db: Db, ids: string[]): CatalogCard[] {
  if (!ids.length) return [];
  const rows = new Map(db.select({ id: catalogItem.id, number: catalogItem.number, nameEn: catalogItem.nameEn, nameDe: catalogItem.nameDe, rarity: catalogItem.rarity,
    variants: catalogItem.variants, languages: catalogItem.languages, owned: pieces(ctx), mine: ownVariants(ctx), wished: wished(ctx) }).from(catalogItem).where(inArray(catalogItem.id, ids)).all().map(r => [r.id, r]));
  return ids.map(id => rows.get(id)!).map(({ mine, ...r }) => { const variants = r.variants ?? []; const own = new Set(JSON.parse(mine) as string[]); return { ...r, wished: !!r.wished, variants, ownedVariants: variants.filter(v => own.has(v)) }; });
}

// Sets in der Reihenfolge der Spielseite: neueste zuerst, ohne Datum am Ende; umgekehrt älteste zuerst, ohne Datum weiter am Ende.
const setOrderBy = (reverse: boolean) => [sql`${catalogSet.releaseDate} IS NULL`, reverse ? sql`${catalogSet.releaseDate} ASC` : sql`${catalogSet.releaseDate} DESC`,
  reverse ? desc(catalogSet.code) : asc(catalogSet.code), reverse ? desc(catalogSet.id) : asc(catalogSet.id)];
const setOrder = setOrderBy(false);

/** Sets eines eingeschalteten Spiels mit mindestens einer sichtbaren Karte, für den Set-Filter der Kartenliste. */
export function catalogCardSets(ctx: UserContext, gameId: string): CardSetRef[] {
  const db = database(ctx);
  if (!enabled(db, gameId)) return [];
  return db.select({ id: catalogSet.id, code: catalogSet.code, nameEn: catalogSet.nameEn, nameDe: catalogSet.nameDe }).from(catalogSet)
    .where(and(eq(catalogSet.gameId, gameId), sql`NOT EXISTS (SELECT 1 FROM catalog_set_alias a WHERE a.old_id = catalog_set.id)`,
      sql`EXISTS (SELECT 1 FROM catalog_item WHERE catalog_item.game_id = catalog_set.game_id AND catalog_item.set_id = catalog_set.id AND catalog_item.kind = 'card' AND ${visible})`))
    .orderBy(...setOrder).all();
}

/**
 * Auswahl des Set-Filters der Produktliste (Spec Katalog-Filter §2): Sets mit sichtbaren Produkten, `withoutSet`: mindestens ein sichtbares
 * Produkt ohne Set. Erst einmal die Set-IDs der Produkte, dann die Sets: die Indizes auf `set_id` gelten nur für Karten, ein `EXISTS` je Set läse jedes Mal das ganze Spiel.
 */
export function catalogProductSets(ctx: UserContext, gameId: string): { sets: CardSetRef[]; withoutSet: boolean } {
  const db = database(ctx);
  if (!enabled(db, gameId)) return { sets: [], withoutSet: false };
  const found = db.selectDistinct({ setId: catalogItem.setId }).from(catalogItem).where(and(eq(catalogItem.gameId, gameId), eq(catalogItem.kind, 'sealed'), visible)).all().map(r => r.setId);
  const ids = found.filter((id): id is string => id !== null);
  const sets = ids.length ? db.select({ id: catalogSet.id, code: catalogSet.code, nameEn: catalogSet.nameEn, nameDe: catalogSet.nameDe }).from(catalogSet)
    .where(and(eq(catalogSet.gameId, gameId), inArray(catalogSet.id, ids), sql`NOT EXISTS (SELECT 1 FROM catalog_set_alias a WHERE a.old_id = catalog_set.id)`)).orderBy(...setOrder).all() : [];
  return { sets, withoutSet: found.includes(null) };
}

/** Seltenheiten der sichtbaren Karten eines Spiels oder Sets (Text der Quelle), ohne Beachtung der Groß- und Kleinschreibung sortiert. */
export function catalogCardRarities(ctx: UserContext, gameId: string, setId?: string): string[] {
  const db = database(ctx);
  if (!enabled(db, gameId)) return [];
  return db.selectDistinct({ rarity: catalogItem.rarity }).from(catalogItem)
    .where(and(eq(catalogItem.gameId, gameId), eq(catalogItem.kind, 'card'), visible, setId ? eq(catalogItem.setId, setId) : undefined, sql`trim(${catalogItem.rarity}) <> ''`))
    .orderBy(sql`lower(${catalogItem.rarity})`, asc(catalogItem.rarity)).all().map(r => r.rarity!);
}

/**
 * Alle Karten eines Spiels (Spec Karten §1), 50 je Seite; Filter (Set, Seltenheit, alle/fehlend/im Bestand), Suche nach Name oder Nummer, Sortierung
 * und Gesamtzahl in SQL vor der Seitenauswahl. Eigene Zahlen nur aus den Posten des Kontos.
 */
export function catalogGameCards(ctx: UserContext, query: { gameId: string; setId?: string; rarity?: string; sort?: GameCardSort; dir?: SortDir; /** Mindestwert in Minor (Spec TCG-27 §2b). */ minValue?: number; filter?: CatalogFilter; q?: string; page?: number; locale?: Locale }): Page<CatalogGameCard> {
  const db = database(ctx);
  if (!enabled(db, query.gameId)) return empty();
  const q = query.q?.trim();
  const search = q ? sql`(${nameMatch(q)} OR ${catalogItem.numberKey} = ${q.slice(0, 50).toUpperCase()})` : undefined;
  const where = and(eq(catalogItem.gameId, query.gameId), eq(catalogItem.kind, 'card'), visible, query.setId ? eq(catalogItem.setId, query.setId) : undefined,
    query.rarity ? eq(catalogItem.rarity, query.rarity) : undefined, filterBy(ctx, query.filter), search);
  const sort = query.sort === 'name' || query.sort === 'value' ? query.sort : 'set';
  const reverse = reversed(sort, query.dir);
  // Erst die 50 IDs der Seite sortiert, dann ihre Angaben: sonst liefen die eigenen Zahlen je Zeile des ganzen Spiels mit in die Sortierung.
  const details = (ids: string[]): CatalogGameCard[] => {
    if (!ids.length) return [];
    const rows = new Map(db.select({ id: catalogItem.id, number: catalogItem.number, nameEn: catalogItem.nameEn, nameDe: catalogItem.nameDe, rarity: catalogItem.rarity,
      variants: catalogItem.variants, languages: catalogItem.languages, owned: pieces(ctx), mine: ownVariants(ctx), wished: wished(ctx),
      set: { id: catalogSet.id, code: catalogSet.code, nameEn: catalogSet.nameEn, nameDe: catalogSet.nameDe } })
      .from(catalogItem).innerJoin(catalogSet, eq(catalogSet.id, catalogItem.setId)).where(inArray(catalogItem.id, ids)).all().map(r => [r.id, r]));
    return ids.map(id => rows.get(id)!).map(({ mine, ...r }) => { const variants = r.variants ?? []; const own = new Set(JSON.parse(mine) as string[]); return { ...r, wished: !!r.wished, variants, ownedVariants: variants.filter(v => own.has(v)) }; });
  };
  // Wert oder Mindestwert: alle passenden IDs in Standardsortierung (bei Wert) bzw. der gewählten, dann Sortierwerte (Spec TCG-27 §3, §2b).
  const minValue = minimum(query.minValue);
  if (sort === 'value' || minValue !== undefined) {
    const order = sort === 'name' ? [ordered(displayName(query.locale), reverse), ordered(catalogItem.id, reverse)]
      : [...setOrderBy(sort === 'set' && reverse), ordered(numberOrderSql, sort === 'set' && reverse), ordered(catalogItem.id, sort === 'set' && reverse)];
    return pagedIds(byValue(ctx, db.select({ id: catalogItem.id }).from(catalogItem).innerJoin(catalogSet, eq(catalogSet.id, catalogItem.setId)).where(where)
      .orderBy(...order).all().map(r => r.id), { sort, dir: query.dir, minValue }), query.page, details);
  }
  const byName = sort === 'name';
  // Set und Nummer in zwei Stufen: Anzahl je Set in Set-Reihenfolge, dann nur die Sets der Seite nach Nummer; so läuft die
  // Nummernsortierung nie über alle Karten des Spiels. Umgekehrt: Sets in umgekehrter Reihenfolge, im Set die höchste Nummer zuerst.
  const perSet = byName ? [] : db.select({ setId: catalogItem.setId, n: sql<number>`count(*)` }).from(catalogItem).innerJoin(catalogSet, eq(catalogSet.id, catalogItem.setId))
    .where(where).groupBy(catalogItem.setId).orderBy(...setOrderBy(reverse)).all();
  const total = byName ? db.select({ n: sql<number>`count(*)` }).from(catalogItem).innerJoin(catalogSet, eq(catalogSet.id, catalogItem.setId)).where(where).get()!.n
    : perSet.reduce((sum, r) => sum + r.n, 0);
  const pageIds = (offset: number): string[] => {
    if (byName) return db.select({ id: catalogItem.id }).from(catalogItem).innerJoin(catalogSet, eq(catalogSet.id, catalogItem.setId)).where(where)
      .orderBy(ordered(displayName(query.locale), reverse), ordered(catalogItem.id, reverse)).limit(CATALOG_PAGE_SIZE).offset(offset).all().map(r => r.id);
    const out: string[] = []; let start = 0;
    for (const { setId, n } of perSet) {
      if (out.length >= CATALOG_PAGE_SIZE) break;
      if (start + n > offset) {
        const skip = Math.max(0, offset - start);
        out.push(...db.select({ id: catalogItem.id }).from(catalogItem).where(and(where, eq(catalogItem.setId, setId!))).orderBy(ordered(numberOrderSql, reverse), ordered(catalogItem.id, reverse))
          .limit(CATALOG_PAGE_SIZE - out.length).offset(skip).all().map(r => r.id));
      }
      start += n;
    }
    return out;
  };
  return paged(total, query.page, offset => details(pageIds(offset)));
}

/**
 * Fehlende Karten eines Sets für „Fehlende auf die Wunschliste“ (Spec Wunschliste §1): ohne `master` Karten ganz ohne aktiven Posten,
 * mit `master` je Karte die Varianten ohne aktiven Posten; dieselben Regeln wie der Filter „fehlend“.
 */
export function missingCards(ctx: UserContext, query: { gameId: string; setId: string; master?: boolean }): { id: string; variants: string[] }[] {
  const db = database(ctx);
  if (!enabled(db, query.gameId)) return [];
  return db.select({ id: catalogItem.id, variants: catalogItem.variants, mine: ownVariants(ctx) }).from(catalogItem)
    .where(and(eq(catalogItem.gameId, query.gameId), eq(catalogItem.setId, query.setId), eq(catalogItem.kind, 'card'), visible, filterBy(ctx, 'missing', query.master)))
    .orderBy(sql`pb_number_order(coalesce(${catalogItem.number}, ${catalogItem.numberKey}))`, asc(catalogItem.id)).all()
    .map(row => { const own = new Set(JSON.parse(row.mine) as string[]); return { id: row.id, variants: (row.variants ?? []).filter(v => !own.has(v)) }; });
}

/**
 * Sealed-Produkte eines Spiels mit eigener Stückzahl; neueste zuerst (ohne Datum am Ende), nach Name oder nach Wert, je in beiden Richtungen;
 * Fortschritt je Kategorie (immer das ganze Spiel). `setId: null`: nur Produkte ohne Set; eine unbekannte `category` wirkt nicht.
 */
export function catalogProducts(ctx: UserContext, query: { gameId: string; setId?: string | null; category?: string; sort?: ProductSort; dir?: SortDir; /** Mindestwert in Minor (Spec TCG-27 §2b). */ minValue?: number; filter?: CatalogFilter; q?: string; page?: number; locale?: Locale }): Page<CatalogProduct> & { categories: { category: string | null; total: number; owned: number }[] } {
  const db = database(ctx);
  if (!enabled(db, query.gameId)) return { ...empty(), categories: [] };
  const base = and(eq(catalogItem.gameId, query.gameId), eq(catalogItem.kind, 'sealed'), visible);
  const categories = productCategories(ctx, db, query.gameId);
  const inSet = query.setId === null ? isNull(catalogItem.setId) : query.setId ? eq(catalogItem.setId, query.setId) : undefined;
  const ofCategory = query.category && categories.some(c => c.category === query.category) ? eq(catalogItem.category, query.category) : undefined;
  const where = and(base, inSet, ofCategory, filterBy(ctx, query.filter), nameMatch(query.q));
  const sort = query.sort === 'name' || query.sort === 'value' ? query.sort : 'date';
  const reverse = reversed(sort, query.dir);
  const byDate = (rev: boolean) => [sql`${catalogItem.releaseDate} IS NULL`, ordered(catalogItem.releaseDate, rev, 'desc'), ordered(displayName(query.locale), rev), ordered(catalogItem.id, rev)];
  const order = sort === 'name' ? [ordered(displayName(query.locale), reverse), ordered(catalogItem.id, reverse)] : byDate(reverse);
  const details = (ids: string[]): CatalogProduct[] => {
    if (!ids.length) return [];
    const rows = new Map(db.select({ item: catalogItem, set: catalogSet, owned: pieces(ctx), wished: wished(ctx) }).from(catalogItem)
      .leftJoin(catalogSet, eq(catalogSet.id, catalogItem.setId)).where(inArray(catalogItem.id, ids)).all().map(r => [r.item.id, r]));
    return ids.map(id => rows.get(id)!).map(({ item, set, owned, wished: wish }): CatalogProduct => ({ wished: !!wish, id: item.id, nameEn: item.nameEn, nameDe: item.nameDe, category: item.category,
      set: set ? { id: set.id, code: set.code, nameEn: set.nameEn, nameDe: set.nameDe } : null, languages: item.languages, editionNote: item.editionNote, releaseDate: item.releaseDate, owned }));
  };
  const minValue = minimum(query.minValue);
  const page = sort === 'value' || minValue !== undefined
    ? pagedIds(byValue(ctx, db.select({ id: catalogItem.id }).from(catalogItem).where(where).orderBy(...(sort === 'value' ? byDate(false) : order)).all().map(r => r.id), { sort, dir: query.dir, minValue }), query.page, details)
    : paged(count(db, where), query.page, offset => details(db.select({ id: catalogItem.id }).from(catalogItem).where(where).orderBy(...order).limit(CATALOG_PAGE_SIZE).offset(offset).all().map(r => r.id)));
  return { ...page, categories };
}

function productCategories(ctx: UserContext, db: Db, gameId: string) {
  return db.select({ category: catalogItem.category, total: sql<number>`count(*)`, owned: sql<number>`coalesce(sum(${ownedBy(ctx)}), 0)` }).from(catalogItem)
    .where(and(eq(catalogItem.gameId, gameId), eq(catalogItem.kind, 'sealed'), visible)).groupBy(catalogItem.category).orderBy(asc(catalogItem.category)).all();
}
/** Fortschritt je Kategorie wie `catalogProducts(...).categories`, ohne die Liste: für Kopf und Filter, die vor der Liste erscheinen. */
export function catalogProductCategories(ctx: UserContext, gameId: string): { category: string | null; total: number; owned: number }[] {
  const db = database(ctx);
  return enabled(db, gameId) ? productCategories(ctx, db, gameId) : [];
}

/**
 * Kosten bis vollständig in einer Währung: Summe der zugelassenen Stückpreise, `null` ohne einen; Fehlende ohne Preis zählen nie als 0.
 * `sources`: Quellen der gezählten Stückpreise mit jüngstem Abrufstand, je Quelle einmal, für die Fußzeile (Spec Preise §7.7b).
 */
export type CompletionCost = { minor: number | null; priced: number; unpriced: number; sources: { source: string; currency: string; priceDay: string | null }[] };
/**
 * Fortschritt eines Sets (Spec Set-Fortschritt A2): Karten wie `catalogSets`, Master-Set als (Karte, Variante)-Paare, Kosten bis
 * vollständig je Kontowährung, für Karten (günstigste Variante mit Preis je fehlender Karte) und Master-Set (jede fehlende Variante,
 * je ein Stück). Bei Hobby statt Beträgen der Hinweis `needs-collector`.
 */
export type SetProgress = { cards: { total: number; owned: number }; master: { total: number; owned: number };
  costs: { cards: Record<string, CompletionCost>; master: Record<string, CompletionCost> } | { hint: 'needs-collector' } };
const SET_BATCH = 500;

/**
 * Fortschritt der genannten Sets eines eingeschalteten Spiels, nur aktive eigene Posten. Eine Abfrage je 500 Sets, ein Lauf über die
 * Karten und eine Lesesitzung für alle Preise (Summenmodus `admittedCatalogUnitsSync`); Sets anderer Spiele fehlen im Ergebnis.
 */
export async function setProgress(ctx: UserContext, query: { gameId: string; setIds: string[]; currencies?: string[] }, opts: { now?: Date; timezone?: string; maxAgeDays?: number } = {}): Promise<Map<string, SetProgress>> {
  return collectionTransaction(ctx, scoped => {
    const db = database(scoped);
    const out = new Map<string, SetProgress>();
    if (!enabled(db, query.gameId)) return out;
    const ids = [...new Set(query.setIds)];
    const cards: { setId: string; id: string; variants: string[]; owned: Set<string> }[] = [];
    for (let i = 0; i < ids.length; i += SET_BATCH) {
      const chunk = ids.slice(i, i + SET_BATCH);
      for (const set of db.select({ id: catalogSet.id }).from(catalogSet).where(and(eq(catalogSet.gameId, query.gameId), inArray(catalogSet.id, chunk))).all()) {
        out.set(set.id, { cards: { total: 0, owned: 0 }, master: { total: 0, owned: 0 }, costs: { hint: 'needs-collector' } });
      }
      for (const row of db.select({ setId: catalogItem.setId, id: catalogItem.id, variants: catalogItem.variants, mine: ownVariants(scoped) }).from(catalogItem)
        .where(and(eq(catalogItem.gameId, query.gameId), inArray(catalogItem.setId, chunk), eq(catalogItem.kind, 'card'), visible)).all()) {
        cards.push({ setId: row.setId!, id: row.id, variants: row.variants ?? [], owned: new Set(JSON.parse(row.mine) as string[]) });
      }
    }
    for (const card of cards) {
      const progress = out.get(card.setId); if (!progress) continue;
      progress.cards.total++; if (card.owned.size) progress.cards.owned++;
      progress.master.total += card.variants.length; progress.master.owned += card.variants.filter(v => card.owned.has(v)).length;
    }
    const currencies = query.currencies ?? accountCurrenciesSync(scoped);
    const missing = cards.flatMap(card => card.variants.filter(v => !card.owned.has(v)).map(variant => ({ gameId: query.gameId, itemId: card.id, variant })));
    const units = admittedCatalogUnitsSync(scoped, missing, currencies, opts);
    if (!units) return out;
    // Nur angebotene Währungen, je eine eigene Summe (Spec Preise §7.4).
    const offered = availableCurrencies(db); const shown = currencies.filter(c => offered.includes(c));
    const empty = () => Object.fromEntries(shown.map(c => [c, { minor: null, priced: 0, unpriced: 0, sources: [] } as CompletionCost]));
    const add = (cost: CompletionCost, currency: string, unit: AdmittedUnit | undefined) => {
      if (unit === undefined) { cost.unpriced++; return; }
      cost.minor = (cost.minor ?? 0) + unit.minor; cost.priced++;
      const known = cost.sources.find(s => s.source === unit.source);
      if (!known) cost.sources.push({ source: unit.source, currency, priceDay: unit.priceDay });
      else if (unit.priceDay && (!known.priceDay || unit.priceDay > known.priceDay)) known.priceDay = unit.priceDay;
    };
    for (const progress of out.values()) progress.costs = { cards: empty(), master: empty() };
    for (const card of cards) {
      const progress = out.get(card.setId); if (!progress || 'hint' in progress.costs) continue;
      const unit = (variant: string, currency: string) => units.get(`${card.id}\t${variant}`)?.get(currency);
      for (const currency of shown) {
        for (const variant of card.variants) if (!card.owned.has(variant)) add(progress.costs.master[currency], currency, unit(variant, currency));
        if (card.owned.size) continue;
        const priced = card.variants.map(v => unit(v, currency)).filter((u): u is AdmittedUnit => u !== undefined);
        add(progress.costs.cards[currency], currency, priced.length ? priced.reduce((a, b) => (b.minor < a.minor ? b : a)) : undefined);
      }
    }
    return out;
  });
}
