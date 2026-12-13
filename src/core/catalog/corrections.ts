import { and, asc, eq, exists, inArray, ne, notExists } from 'drizzle-orm';
import type { Db } from '../db/client';
import { catalogAlias, catalogCorrection, catalogItem, catalogSet } from '../db/schema/catalog';
import { variantInUse } from '../userdata/instance/collection';
import { fail } from '../collection/rules';
import { OWN_ORIGIN } from './fields';
import { numberKey } from './ids';
import { normalizeSearch, type CatalogRecord } from './records';

// Katalogkorrekturen (Spec Katalog korrigieren §2, §4): bestätigte Werte für Namen, Nummer, Seltenheit und ergänzte Varianten. Sie liegen
// je Objekt und Feld in `catalog_correction` und werden von jedem Schreibweg auf `catalog_item` angewendet: Abgleich (`correctRecord`),
// Paketimport und Alias (`applyCorrections`). Herkunft des Feldes ist dann `packbinder`; die Quellbasis hält fest, was ohne Korrektur stünde.
export type Correction = typeof catalogCorrection.$inferSelect;
type Item = typeof catalogItem.$inferSelect;
export const SCALAR_FIELDS = ['nameEn', 'nameDe', 'number', 'rarity'] as const;
export type ScalarField = typeof SCALAR_FIELDS[number];
const VARIANT = 'variant:';
/** Variante eines Feldes `variant:<id>`, sonst `null`. */
export function variantOf(field: string): string | null { return field.startsWith(VARIANT) ? field.slice(VARIANT.length) : null; }
/** Felder, die an einem Objekt dieser Art korrigiert werden können (§2): Sealed nur den englischen Namen. */
export function correctable(kind: 'card' | 'sealed', field: string): boolean {
  return kind === 'card' ? (SCALAR_FIELDS as readonly string[]).includes(field) || (variantOf(field)?.length ?? 0) > 0 : field === 'nameEn';
}
export function correctionsOf(db: Db, itemId: string): Correction[] {
  return db.select().from(catalogCorrection).where(eq(catalogCorrection.itemId, itemId)).orderBy(asc(catalogCorrection.field)).all();
}
const keyOf = (field: string) => (variantOf(field) === null ? field : 'variants');
/** Varianten mit Ergänzungen: erst die übrigen in ihrer Reihenfolge, dann die ergänzten nach Feld; so ergeben Abgleich und Anwenden dieselbe Liste. */
const unite = (base: readonly string[], added: readonly string[]) => [...base.filter(v => !added.includes(v)), ...added];

/** Eine andere aktive Karte desselben Sets trägt diese Nummer (Spec §3.2: dann nie anwenden). */
export function numberTaken(db: Db, item: Pick<Item, 'id' | 'gameId' | 'setId'>, value: string): boolean {
  if (!item.setId) return false;
  return !!db.select({ id: catalogItem.id }).from(catalogItem).where(and(eq(catalogItem.gameId, item.gameId), eq(catalogItem.setId, item.setId), eq(catalogItem.kind, 'card'),
    eq(catalogItem.status, 'active'), eq(catalogItem.numberKey, numberKey(value)), ne(catalogItem.id, item.id))).get();
}
/** Karten eines Sets, deren Nummernkorrektur diese Quellnummer als Quellbasis hat (wirksame Identität, Spec §4). */
// Von der kleinen Korrekturtabelle aus gelesen, je Zeile ein Schlüsselzugriff: nie ein Lauf über das Set je Datensatz.
export function cardsWithSourceNumber(db: Db, gameId: string, setId: string, key: string): string[] {
  return db.select({ id: catalogCorrection.itemId, sourceValue: catalogCorrection.sourceValue }).from(catalogCorrection)
    .where(and(eq(catalogCorrection.field, 'number'),
      exists(db.select({ id: catalogItem.id }).from(catalogItem).where(and(eq(catalogItem.id, catalogCorrection.itemId), eq(catalogItem.gameId, gameId), eq(catalogItem.kind, 'card'), eq(catalogItem.setId, setId)))),
      notExists(db.select({ id: catalogAlias.oldId }).from(catalogAlias).where(eq(catalogAlias.oldId, catalogCorrection.itemId))))).all()
    .filter(row => row.sourceValue !== null && numberKey(row.sourceValue) === key).map(row => row.id);
}

/**
 * Abgleich (Spec §4, Identität zuerst): legt die Korrekturen des über seine Schlüssel gefundenen Objekts auf den Datensatz und führt vorher die
 * Quellbasis auf die Werte der Quelle nach. Der Datensatz bleibt sonst unverändert; Druckprüfung und Hash sehen die korrigierten Werte.
 */
export function correctRecord<R extends Extract<CatalogRecord, { type: 'card' | 'sealed' }>>(db: Db, itemId: string, record: R): R {
  const kind = db.select({ kind: catalogItem.kind }).from(catalogItem).where(eq(catalogItem.id, itemId)).get()?.kind;
  const corrections = kind === record.type ? correctionsOf(db, itemId).filter(c => correctable(record.type, c.field)) : [];
  if (!corrections.length) return record;
  const next: Record<string, unknown> & { origin: Record<string, string> } = { ...record, origin: { ...record.origin } };
  const added: string[] = [];
  for (const c of corrections) {
    const variant = variantOf(c.field);
    let source: { value: string | null; origin: string | null };
    if (variant !== null) {
      // Quellbasis einer Ergänzung: `true`, wenn die Quelle die Variante inzwischen selbst führt; die Rücknahme lässt sie dann stehen.
      source = { value: record.type === 'card' && record.variants.includes(variant) ? 'true' : null, origin: record.origin.variants ?? null };
      added.push(variant);
    } else {
      source = { value: (record as Record<string, unknown>)[c.field] as string | undefined ?? null, origin: record.origin[c.field] ?? null };
      if (c.field === 'nameDe' && c.value === '') delete next.nameDe; else next[c.field] = c.value;
    }
    next.origin[keyOf(c.field)] = OWN_ORIGIN;
    if (c.sourceValue !== source.value || c.sourceOrigin !== source.origin)
      db.update(catalogCorrection).set({ sourceValue: source.value, sourceOrigin: source.origin }).where(and(eq(catalogCorrection.itemId, itemId), eq(catalogCorrection.field, c.field))).run();
  }
  if (added.length) next.variants = unite(next.variants as string[], added);
  return next as R;
}

/** Abgeleitete Felder wie im Abgleich (`applyRecord`): Druckschlüssel, Adresse und Suchtext; nur so zählt der nächste Abgleich `unchanged`. */
function derived(db: Db, item: Item, next: Pick<Item, 'nameEn' | 'nameDe' | 'number'>): Pick<Item, 'numberKey' | 'slug' | 'nameSearch'> {
  const setCode = item.setId ? db.select({ code: catalogSet.code }).from(catalogSet).where(eq(catalogSet.id, item.setId)).get()?.code : undefined;
  const tail = item.kind === 'card' ? numberKey(next.number ?? '') : normalizeSearch(next.nameEn).replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'product';
  return {
    numberKey: item.kind === 'card' ? numberKey(next.number ?? '') : item.numberKey,
    slug: `${item.gameId}/${setCode ?? 'products'}/${tail}`,
    nameSearch: normalizeSearch(`${next.nameEn} ${item.kind === 'card' ? next.nameDe ?? '' : ''}`),
  };
}
function write(db: Db, item: Item, patch: Partial<Item>): void {
  const merged = { ...item, ...patch };
  const touched = ['nameEn', 'nameDe', 'number'].some(k => k in patch);
  const next = touched ? { ...merged, ...derived(db, item, merged) } : merged;
  const changed = Object.fromEntries(Object.entries(next).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(item[k as keyof Item])));
  if (Object.keys(changed).length) db.update(catalogItem).set({ ...changed, updatedAt: new Date().toISOString() }).where(eq(catalogItem.id, item.id)).run();
}

/**
 * Wendet die Korrekturen eines Objekts auf seine Felder an (Paketimport, Alias, Bestätigen). Steht in einem Feld ein anderer Wert mit fremder
 * Herkunft, kam er seit der letzten Anwendung von außen: er wird die neue Quellbasis.
 */
export function applyCorrections(db: Db, itemId: string): void {
  const item = db.select().from(catalogItem).where(eq(catalogItem.id, itemId)).get(); if (!item) return;
  const corrections = correctionsOf(db, itemId).filter(c => correctable(item.kind, c.field));
  if (!corrections.length) return;
  const patch: Partial<Item> = {}; const origin = { ...item.fieldOrigin }; const added: string[] = [];
  for (const c of corrections) {
    const variant = variantOf(c.field);
    if (variant !== null) { added.push(variant); origin.variants = OWN_ORIGIN; continue; }
    const field = c.field as ScalarField; const current = item[field];
    if ((current ?? '') !== c.value && item.fieldOrigin[field] !== OWN_ORIGIN)
      db.update(catalogCorrection).set({ sourceValue: current ?? null, sourceOrigin: item.fieldOrigin[field] ?? null }).where(and(eq(catalogCorrection.itemId, itemId), eq(catalogCorrection.field, c.field))).run();
    (patch as Record<string, string | null>)[field] = field === 'nameDe' && c.value === '' ? null : c.value;
    origin[field] = OWN_ORIGIN;
  }
  write(db, item, { ...patch, fieldOrigin: origin, ...(item.kind === 'card' && added.length ? { variants: unite(item.variants ?? [], added) } : {}) });
}

/**
 * Legt eine bestätigte Korrektur an oder ersetzt sie (die Quellbasis bleibt) und wendet sie sofort an. Eine Nummer, die eine andere aktive
 * Karte des Sets trägt, wird nie angewendet: `number-taken` (Spec §3.2).
 */
export function setCorrection(db: Db, itemId: string, field: string, value: string, now: string): 'applied' | 'number-taken' {
  const item = db.select().from(catalogItem).where(eq(catalogItem.id, itemId)).get();
  if (!item || !correctable(item.kind, field)) fail('NOT_FOUND');
  if (field === 'number' && numberTaken(db, item, value)) return 'number-taken';
  const existing = db.select().from(catalogCorrection).where(and(eq(catalogCorrection.itemId, itemId), eq(catalogCorrection.field, field))).get();
  const basis = existing ? { sourceValue: existing.sourceValue, sourceOrigin: existing.sourceOrigin }
    : variantOf(field) !== null ? { sourceValue: null, sourceOrigin: item.fieldOrigin.variants ?? null }
    : { sourceValue: item[field as ScalarField] ?? null, sourceOrigin: item.fieldOrigin[field] ?? null };
  db.insert(catalogCorrection).values({ itemId, field, value, ...basis, acceptedAt: now })
    .onConflictDoUpdate({ target: [catalogCorrection.itemId, catalogCorrection.field], set: { value, acceptedAt: now } }).run();
  applyCorrections(db, itemId);
  return 'applied';
}

/**
 * Nimmt eine Korrektur zurück (Spec §3.3): Quellwert und Quellherkunft kommen sofort zurück; eine ergänzte Variante, die die Quelle inzwischen
 * selbst führt, bleibt. Eine Nummer, deren Quellnummer eine andere aktive Karte trägt, bleibt (`NUMBER_TAKEN`); eine ergänzte Variante mit Posten
 * oder Wunsch ebenso (`VARIANT_IN_USE`).
 */
export function revertCorrection(db: Db, itemId: string, field: string): void {
  const c = db.select().from(catalogCorrection).where(and(eq(catalogCorrection.itemId, itemId), eq(catalogCorrection.field, field))).get();
  const item = c && db.select().from(catalogItem).where(eq(catalogItem.id, itemId)).get();
  if (!c || !item) fail('NOT_FOUND');
  const origin = { ...item.fieldOrigin };
  const restore = (key: string, value: string | null) => { if (value === null) delete origin[key]; else origin[key] = value; };
  const variant = variantOf(field);
  if (variant !== null) {
    if (variantInUse(db, itemId, variant)) fail('VARIANT_IN_USE');
    const others = correctionsOf(db, itemId).some(o => o.field !== field && variantOf(o.field) !== null);
    if (!others) restore('variants', c.sourceOrigin);
    db.delete(catalogCorrection).where(and(eq(catalogCorrection.itemId, itemId), eq(catalogCorrection.field, field))).run();
    write(db, item, { variants: c.sourceValue === 'true' ? item.variants : (item.variants ?? []).filter(v => v !== variant), fieldOrigin: origin });
    return;
  }
  if (field === 'number' && (c.sourceValue === null || numberTaken(db, item, c.sourceValue))) fail('NUMBER_TAKEN');
  if (field === 'nameEn' && c.sourceValue === null) fail('NOT_FOUND');
  restore(field, c.sourceOrigin);
  db.delete(catalogCorrection).where(and(eq(catalogCorrection.itemId, itemId), eq(catalogCorrection.field, field))).run();
  write(db, item, { [field]: c.sourceValue, fieldOrigin: origin } as Partial<Item>);
}

/** Objekte eines Paket-Stapels mit Korrekturen (eine Abfrage je Stapel). */
export function correctedItemIds(db: Db, ids: readonly string[]): string[] {
  if (!ids.length) return [];
  return [...new Set(db.select({ id: catalogCorrection.itemId }).from(catalogCorrection).where(inArray(catalogCorrection.itemId, [...ids])).all().map(r => r.id))];
}
