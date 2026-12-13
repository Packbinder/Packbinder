import { DEFAULT_DIR, type CardSort, type CatalogFilter, type GameCardSort, type ProductSort, type SortDir } from '@/core/catalog/repo/browse';
import { normalizeSearch } from '@/core/catalog/records';
import type { Locale } from '@/i18n/routing';

// Parameter der Katalog-Listen (Nachtrag Katalog-Ansicht): Namen und Werte in der Sprache der Seite, intern englisch.
// `master`: Schalter Master-Set der Set-Seite (`?master=1` in beiden Sprachen, Spec Set-Fortschritt A2b), nur bei Karten.
// `kind`: `card` Karten eines Sets, `cards` alle Karten eines Spiels (Spec Karten §1, mit Set-Filter `set` = Set-ID), `sealed` Produkte.
// Filter (Spec Katalog-Filter §2): `set` bei `cards` und `sealed`, Seltenheit nur bei `cards`, Art nur bei `sealed`. Seltenheit und Art werden
// nicht gekürzt: Die Seite vergleicht sie genau mit ihrer Auswahlliste, die Quelle begrenzt ihre Länge nicht.
export type CatalogListKind = 'card' | 'cards' | 'sealed';
export type CatalogState = { page: number; filter: CatalogFilter; sort: CardSort | GameCardSort | ProductSort; dir: SortDir; q: string; master: boolean; set?: string; rarity?: string; category?: string;
  /** Mindestwert in Haupteinheit der ersten Kontowährung, nur eine der Stufen `CATALOG_MIN_VALUES` (Spec TCG-27 §2b). */ minValue?: number };
/** Wert des Filters `set` für „Ohne Set“, in beiden Sprachen gleich wie die Set-ID, die er ersetzt. */
export const CATALOG_NO_SET = 'none';
/** Stufen des Filters Mindestwert in Haupteinheit (Entscheid Orchestrator: optional, nicht Standard). */
export const CATALOG_MIN_VALUES = [1, 5, 10, 50, 100] as const;
const NAMES = { de: { page: 'seite', sort: 'sort', filter: 'filter', q: 'q', set: 'set', rarity: 'seltenheit', category: 'art', minValue: 'mindestwert' }, en: { page: 'page', sort: 'sort', filter: 'filter', q: 'q', set: 'set', rarity: 'rarity', category: 'type', minValue: 'minvalue' } } as const;
const FILTERS = { de: { all: 'alle', missing: 'fehlend', owned: 'im-bestand' }, en: { all: 'all', missing: 'missing', owned: 'owned' } } as const;
const SORTS = { de: { number: 'nummer', name: 'name', date: 'datum', set: 'set', value: 'wert' }, en: { number: 'number', name: 'name', date: 'date', set: 'set', value: 'value' } } as const;
// Sortierung mit Richtung (Spec TCG-27 §2): ein Parameter `sort`, die Endung nennt nur die vom Standard abweichende Richtung.
const DIRS = { de: { asc: '-auf', desc: '-ab' }, en: { asc: '-asc', desc: '-desc' } } as const;
const sortsOf = (kind: CatalogListKind) => (kind === 'card' ? ['number', 'name', 'value'] as const : kind === 'cards' ? ['set', 'name', 'value'] as const : ['date', 'name', 'value'] as const);
/** Wert des Parameters `sort` (und der Optionen im Sortierfeld) für Schlüssel und Richtung in der Sprache der Seite. */
export function catalogSortValue(locale: Locale, sort: CatalogState['sort'], dir: SortDir): string {
  return SORTS[locale][sort] + (dir === DEFAULT_DIR[sort] ? '' : DIRS[locale][dir]);
}
function readSort(raw: string, locale: Locale, kind: CatalogListKind): { sort: CatalogState['sort']; dir: SortDir } {
  const sorts: readonly CatalogState['sort'][] = sortsOf(kind);
  for (const sort of sorts) for (const dir of ['asc', 'desc'] as const) if (catalogSortValue(locale, sort, dir) === raw) return { sort, dir };
  return { sort: sorts[0], dir: DEFAULT_DIR[sorts[0]] };
}
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';
const key = <T extends string>(map: Record<T, string>, value: string) => (Object.entries(map) as [T, string][]).find(([, v]) => v === value)?.[0];

/** Liest Seite, Filter, Sortierung und Suche aus der Adresse; Ungültiges wird zum Standard. */
export function catalogQuery(search: Record<string, string | string[] | undefined>, locale: Locale, kind: CatalogListKind): CatalogState {
  const n = NAMES[locale];
  return {
    page: Math.max(1, Math.trunc(Number(one(search[n.page]))) || 1),
    filter: key(FILTERS[locale], one(search[n.filter])) ?? 'all',
    ...readSort(one(search[n.sort]), locale, kind),
    q: one(search[n.q]).trim().slice(0, 100),
    master: kind === 'card' && one(search.master) === '1',
    ...(kind !== 'card' && one(search[n.set]) ? { set: one(search[n.set]).slice(0, 100) } : {}),
    ...(kind === 'cards' && one(search[n.rarity]) ? { rarity: one(search[n.rarity]) } : {}),
    ...(kind === 'sealed' && one(search[n.category]) ? { category: one(search[n.category]) } : {}),
    ...(CATALOG_MIN_VALUES.some(v => String(v) === one(search[n.minValue])) ? { minValue: Number(one(search[n.minValue])) } : {}),
  };
}

/** Adress-Parameter für einen Zustand, ohne Standardwerte. */
export function catalogSearch(locale: Locale, kind: CatalogListKind, state: CatalogState): Record<string, string> {
  const n = NAMES[locale]; const out: Record<string, string> = {};
  if (state.page > 1) out[n.page] = String(state.page);
  if (state.filter !== 'all') out[n.filter] = FILTERS[locale][state.filter];
  const standard = sortsOf(kind)[0];
  if (state.sort !== standard || state.dir !== DEFAULT_DIR[standard]) out[n.sort] = catalogSortValue(locale, state.sort, state.dir);
  if (state.q) out[n.q] = state.q;
  if (state.master && kind === 'card') out.master = '1';
  if (state.set && kind !== 'card') out[n.set] = state.set;
  if (state.rarity && kind === 'cards') out[n.rarity] = state.rarity;
  if (state.category && kind === 'sealed') out[n.category] = state.category;
  if (state.minValue !== undefined) out[n.minValue] = String(state.minValue);
  return out;
}

/** Sortierungen einer Liste als (Schlüssel, Richtung)-Paare mit dem Wert des Sortierfelds, je Schlüssel zuerst die Standardrichtung. */
export type CatalogSortOption = { sort: CatalogState['sort']; dir: SortDir; value: string };
/** Feldnamen und Werte der Filterformulare in der Sprache der Seite. */
export function catalogFields(locale: Locale) {
  const sortOptions = (kind: CatalogListKind): CatalogSortOption[] => sortsOf(kind).flatMap(sort => {
    const first = DEFAULT_DIR[sort]; const second: SortDir = first === 'asc' ? 'desc' : 'asc';
    return [first, second].map(dir => ({ sort, dir, value: catalogSortValue(locale, sort, dir) }));
  });
  return { names: NAMES[locale], filters: FILTERS[locale], sortOptions };
}

/**
 * Ziel eines Spaltenkopfs (Spec TCG-27 §2): eine andere Spalte sortiert in ihrer Standardrichtung, die aktive dreht um; immer Seite 1,
 * Filter und Suche bleiben. `active`: Richtung, wenn die Liste gerade nach dieser Spalte sortiert ist.
 */
export function catalogSortTarget(state: CatalogState, sort: CatalogState['sort']): { target: CatalogState; active: SortDir | null } {
  const active = state.sort === sort ? state.dir : null;
  return { active, target: { ...state, page: 1, sort, dir: active ? (active === 'asc' ? 'desc' : 'asc') : DEFAULT_DIR[sort] } };
}

/** Teilt einen Namen in Stücke, der Treffer der Suche ist markiert; Akzente sowie Groß- und Kleinschreibung zählen nicht. */
export function highlight(text: string, q: string): { text: string; mark: boolean }[] {
  const needle = normalizeSearch(q.trim());
  if (!needle) return [{ text, mark: false }];
  // Je Zeichen des Originals sein normalisierter Text, damit Treffer auf die Original-Positionen zurückfallen.
  const chars = [...text]; const starts: number[] = []; let folded = '';
  for (const c of chars) { starts.push(folded.length); folded += normalizeSearch(c); }
  const at = folded.indexOf(needle);
  if (at < 0) return [{ text, mark: false }];
  const from = starts.findLastIndex(s => s <= at); const end = at + needle.length;
  let to = starts.findIndex(s => s >= end); if (to < 0) to = chars.length;
  return [{ text: chars.slice(0, from).join(''), mark: false }, { text: chars.slice(from, to).join(''), mark: true }, { text: chars.slice(to).join(''), mark: false }].filter(p => p.text);
}
