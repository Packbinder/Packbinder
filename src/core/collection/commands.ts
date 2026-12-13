import { sweepPhotos } from './photos';
import { eq } from 'drizzle-orm';
import type { UserContext } from '../auth/types';
import { catalogGame, catalogItem } from '../db/schema/catalog';
import { resolveCatalogIdSync } from '../catalog/ids';
import { ownProductForPromotion } from '../userdata/instance/collection';
import { collectionConfig, fail, gradeOf, validName, validateEntry, validateTraits } from './rules';
import * as store from './repo/store';
import { knownCurrencies, mainCurrency } from '../pricing/currency';
import { calendarDay } from '../pricing/day';
import type { Entry, EntryFilter, EntryInput, EntryWrite } from './types';
import { collectionTransaction } from './transaction';
import { redistributeAfterChange } from './distribution';

export { collectionTransaction };
/** Löst Objekt, Ordner und Währung eines Postens innerhalb der Transaktion auf und prüft seine Merkmale. */
export function resolveInput(ctx: UserContext, input: EntryInput, allowRetired = false, viaOwnProductId: string | null = null): EntryWrite {
  const db = ctx.db!;
  let itemId = input.itemId ?? null; let ownProductId = input.ownProductId ?? null;
  if (ownProductId) {
    const own = ownProductForPromotion(db, ownProductId); if (!own || own.state === 'private' && own.userId !== ctx.userId) fail('NOT_FOUND');
    if (own.state === 'private') { viaOwnProductId = null; validateTraits(input, own); }
    else { viaOwnProductId = own.id; itemId = own.promotedItemId; ownProductId = null; if (!itemId) fail('NOT_FOUND'); }
  }
  if (itemId) {
    itemId = resolveCatalogIdSync(db, itemId); if (!itemId) fail('NOT_FOUND');
    const item = db.select().from(catalogItem).where(eq(catalogItem.id, itemId)).get();
    if (!item || (!allowRetired && item.status === 'retired')) fail('NOT_FOUND');
    if (!db.select().from(catalogGame).where(eq(catalogGame.id, item.gameId)).get()?.enabled) fail('UNKNOWN_GAME');
    validateTraits(input, item);
  }
  if (input.folderId && !store.folder(ctx, input.folderId)) fail('NOT_FOUND');
  // Kaufpreis-Währung (Spec Preise §7.7): bekannte Währung, sonst die Hauptwährung des Kontos; umgerechnet wird nie.
  if (input.purchaseCurrency !== undefined && !knownCurrencies().includes(input.purchaseCurrency)) fail('INVALID_CURRENCY');
  return { itemId, ownProductId, viaOwnProductId, quantity: input.quantity, language: input.language, condition: input.condition,
    variant: input.variant ?? null, purchaseMinor: input.purchaseMinor ?? null, purchaseCurrency: input.purchaseCurrency ?? mainCurrency(ctx),
    purchaseDate: input.purchaseDate ?? null, folderId: input.folderId ?? null, note: input.note ?? '', ...gradeOf(input) };
}
/** Gleiche Merkmale für das Zusammenführen (ohne Status, Herkunft und „von Hand“; die prüft der Aufrufer). */
export const ENTRY_KEYS = ['itemId', 'ownProductId', 'viaOwnProductId', 'language', 'variant', 'condition', 'folderId', 'purchaseMinor', 'purchaseCurrency', 'purchaseDate', 'gradeCompany', 'gradeLabel', 'gradeCert'] as const;
type EntryKeys = { [K in (typeof ENTRY_KEYS)[number]]?: Entry[K] };
export function sameEntry(a: EntryKeys, b: EntryKeys): boolean { return ENTRY_KEYS.every(key => (a[key] ?? null) === (b[key] ?? null)); }
/**
 * Führt einen wieder aktiven Posten (Zurücksetzen einer Öffnung, „Doch nicht verkauft“) mit einem gleichen aktiven Posten zusammen
 * (etwa dem Rest beim Teilen): gleiche Merkmale, Herkunft, „von Hand“ und Notiz. Liefert den verbleibenden Posten.
 */
export function mergeWithTwin(ctx: UserContext, back: Entry): Entry {
  const twin = store.activeEntries(ctx).find(row => row.id !== back.id && sameEntry(row, back) && row.openedFromEntryId === back.openedFromEntryId
    && row.purchaseManual === back.purchaseManual && row.note === back.note && row.quantity + back.quantity <= 10000);
  if (!twin) return back;
  const merged = store.mergeEntries(ctx, twin.id, [back.id])!;
  // Ein Posten mit Foto bleibt getrennt stehen (`mergeEntries`).
  return store.entry(ctx, back.id) ?? merged;
}
/** Bestelldatum eines Postens mit Status `ordered` (Spec Bestellt §2): Kaufdatum, sonst heute in der Zeitzone der Instanz. */
export const orderDay = (purchaseDate: string | null | undefined): string => purchaseDate ?? calendarDay(new Date(), collectionConfig().timezone);
/** `ordered`: gekauft, aber noch nicht da (Spec Bestellt §2); eine eigene Zeile, die nie mit einem Posten zusammengeführt wird. */
export async function addEntry(ctx: UserContext, input: EntryInput, opts: { merge?: boolean; ordered?: boolean } = {}): Promise<{ entry: Entry; noteIgnored?: true } | { duplicateOf: Entry }> {
  validateEntry(input);
  return collectionTransaction(ctx, scoped => {
    const value = resolveInput(scoped, input);
    if (opts.ordered) {
      store.takeRate(scoped, 'entry', collectionConfig().entryLimitPerHour);
      return { entry: store.insertEntry(scoped, { ...value, status: 'ordered', statusAt: orderDay(value.purchaseDate) }) };
    }
    // Dublette nur bei gleicher Kaufpreis-Währung: 10 EUR und 10 USD bleiben zwei Posten. Zusammengeführt wird nur mit einem aktiven
    // Posten ohne Herkunft aus einer Öffnung und ohne Preis von Hand (Spec Öffnen §3), nie über Öffnungen hinweg.
    const duplicate = store.activeEntries(scoped).find(row => sameEntry(row, value) && row.openedFromEntryId === null && !row.purchaseManual);
    if (duplicate) {
      if (!opts.merge) return { duplicateOf: duplicate };
      const quantity = duplicate.quantity + value.quantity; validateEntry({ ...value, quantity });
      return { entry: store.changeEntry(scoped, duplicate.id, { quantity })!, ...(input.note !== undefined && duplicate.note !== input.note ? { noteIgnored: true as const } : {}) };
    }
    store.takeRate(scoped, 'entry', collectionConfig().entryLimitPerHour);
    return { entry: store.insertEntry(scoped, value) };
  });
}
export async function updateEntry(ctx: UserContext, id: string, patch: Partial<EntryInput>): Promise<Entry> {
  return collectionTransaction(ctx, scoped => {
    const current = store.entry(scoped, id); if (!current) fail('NOT_FOUND');
    // Ein verkaufter Posten ändert nur die Notiz; Verkaufsfelder über `updateSale`, alles andere erst nach „Doch nicht verkauft“ (Spec Verkaufen §1).
    if (current.status === 'sold' && (Object.keys(patch) as (keyof EntryInput)[]).some(key => key !== 'note' && (patch[key] ?? null) !== (current[key] ?? null))) fail('ENTRY_SOLD');
    const input = { ...current, ...patch }; validateEntry(input);
    const sameItem = input.itemId === current.itemId || !!input.itemId && !!current.itemId && resolveCatalogIdSync(scoped.db!, input.itemId) === current.itemId;
    const sameTarget = sameItem && input.ownProductId === current.ownProductId;
    const value = resolveInput(scoped, input, sameTarget, sameTarget ? current.viaOwnProductId : null);
    // Ein geöffneter Posten bleibt Sealed: sein Inhalt verweist auf ihn (Spec Öffnen §3).
    if (current.status === 'opened' && objectKind(scoped, value) !== 'sealed') fail('OPENED_STAYS_SEALED');
    // „Von Hand“ nur am Inhalt einer Öffnung und nur, wenn sich der Kaufpreis wirklich ändert (Plan Öffnen O1: die Oberfläche sendet ihn
    // auch bei reinen Notizänderungen mit). Ein geleerter Preis gibt den Posten der Verteilung zurück.
    const priceChanged = value.purchaseMinor !== current.purchaseMinor || value.purchaseCurrency !== current.purchaseCurrency;
    const purchaseManual = current.openedFromEntryId !== null && priceChanged ? value.purchaseMinor !== null : current.purchaseManual;
    // Anderes Objekt oder andere Variante: ein neuer Besitz für den Verlauf (Spec Preise §2). Eine Alias-ID desselben Objekts nicht.
    // Das Bestelldatum folgt dem Kaufdatum; ein geleertes Kaufdatum lässt es stehen (Spec Bestellt §2).
    const statusAt = current.status === 'ordered' ? { statusAt: value.purchaseDate ?? current.statusAt } : {};
    const changed = store.changeEntry(scoped, id, { ...value, purchaseManual, ...statusAt }, { newPossession: !sameTarget || (value.variant ?? null) !== (current.variant ?? null) })!;
    // Inhalt oder Einstand einer Öffnung geändert: neu verteilen, damit der aktive Einstand dem der obersten Öffnung gleich bleibt.
    redistributeAfterChange(scoped, changed);
    return store.entry(scoped, id)!;
  });
}
/**
 * „Eingetroffen“ (Spec Bestellt §2): `quantity` Stück eines bestellten Postens werden aktiv, der Besitz beginnt heute, Kaufpreis und
 * -datum bleiben. Bei weniger als der ganzen Menge wird geteilt wie beim Teilverkauf, der Rest bleibt bestellt. Ein gleicher aktiver Posten
 * nimmt die Stück auf (`mergeWithTwin`), sonst stünden zwei gleiche Zeilen im Bestand. Liefert den aktiven Posten.
 */
export async function arriveEntry(ctx: UserContext, id: string, quantity: number): Promise<Entry> {
  const entry = collectionTransaction(ctx, scoped => {
    const row = store.entry(scoped, id); if (!row) fail('NOT_FOUND');
    if (row.status !== 'ordered') fail('NOT_ORDERED');
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > row.quantity) fail('INVALID_QUANTITY');
    const arrived = { status: 'active' as const, statusAt: null };
    const part = quantity === row.quantity ? row : store.splitEntry(scoped, id, quantity, arrived)!;
    const active = store.changeEntry(scoped, part.id, arrived, { newPossession: true })!;
    const back = mergeWithTwin(scoped, active);
    return store.entry(scoped, back.id) ?? back;
  });
  // Ein zusammengelegter Posten nimmt sein Foto mit (Spec Bilder B4).
  await sweepPhotos(ctx);
  return entry;
}
export async function deleteEntry(ctx: UserContext, id: string): Promise<void> {
  collectionTransaction(ctx, scoped => {
    const row = store.entry(scoped, id); if (!row) fail('NOT_FOUND');
    // Ein geöffneter Posten geht nur über „Zurücksetzen“ (Spec Öffnen §1, beide Wege); Löschen ließe seinen Inhalt mit Einstand stehen,
    // während die Eltern-Öffnung neu verteilt, und zählte den Einstand doppelt (Nachbesserung PR #59).
    if (row.status === 'opened') fail('OPENING_RESET_ONLY');
    store.removeEntry(scoped, id);
    // Gelöschter Inhalt: die Öffnung verteilt neu.
    if (row.openedFromEntryId) redistributeAfterChange(scoped, { id: row.openedFromEntryId, status: 'opened', openedFromEntryId: null });
  });
  // Ein Foto des Postens fällt mit ihm (Zeile per Fremdschlüssel, Datei hier; Spec Bilder B4).
  await sweepPhotos(ctx);
}
export async function listEntries(ctx: UserContext, filter: EntryFilter = {}): Promise<Entry[]> {
  return collectionTransaction(ctx, scoped => store.activeEntries(scoped).filter(row => {
    const object = row.itemId ? scoped.db!.select().from(catalogItem).where(eq(catalogItem.id, row.itemId)).get() : store.privateProduct(scoped, row.ownProductId!);
    return (!filter.gameId || object?.gameId === filter.gameId) && (!filter.kind || object?.kind === filter.kind) && (filter.folderId === undefined || row.folderId === filter.folderId);
  }));
}
/** Art des Objekts eines Postens (Katalog oder eigenes Produkt). */
export function objectKind(ctx: UserContext, row: { itemId?: string | null; ownProductId?: string | null }): 'card' | 'sealed' | undefined {
  return row.itemId ? ctx.db!.select().from(catalogItem).where(eq(catalogItem.id, row.itemId)).get()?.kind : row.ownProductId ? store.privateProduct(ctx, row.ownProductId)?.kind : undefined;
}
export async function createFolder(ctx: UserContext, name: string) {
  name = validName(name, 60); return collectionTransaction(ctx, scoped => { if (store.folders(scoped).some(f => f.nameKey === name.toLowerCase())) fail('FOLDER_EXISTS'); return store.insertFolder(scoped, name); });
}
export async function renameFolder(ctx: UserContext, id: string, name: string) {
  name = validName(name, 60); return collectionTransaction(ctx, scoped => {
    if (!store.folder(scoped, id)) fail('NOT_FOUND');
    if (store.folders(scoped).some(f => f.id !== id && f.nameKey === name.toLowerCase())) fail('FOLDER_EXISTS'); return store.changeFolder(scoped, id, name)!;
  });
}
export async function deleteFolder(ctx: UserContext, id: string): Promise<void> { collectionTransaction(ctx, scoped => { if (!store.removeFolder(scoped, id)) fail('NOT_FOUND'); }); }
export async function listFolders(ctx: UserContext) { return store.folders(ctx); }
