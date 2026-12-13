import { eq } from 'drizzle-orm';
import type { UserContext } from '../auth/types';
import { catalogGame } from '../db/schema/catalog';
import { objectKind, orderDay, resolveInput, sameEntry } from './commands';
import { addOpeningContentSync } from './opening';
import { collectionConfig, fail, gameManifest, validCategory, validName, validateEntry } from './rules';
import * as store from './repo/store';
import { insertOwnProduct, ownProducts } from './repo/products';
import { pendingCount, pendingRow, pendingRows, removePending, type PendingRow } from './repo/pending';
import { collectionTransaction } from './transaction';
import type { Entry, EntryInput, OwnProduct } from './types';

// Liste „Zu klären“ (Nachtrag Abgleich §2): Zeilen eines Konto-Imports, die der Import nicht übernehmen konnte. Jede Aktion läuft in
// einer `BEGIN IMMEDIATE`-Transaktion; die Zeile gehört dem Konto (sonst NOT_FOUND), Anlegen und Entfernen geschehen zusammen.
export type { PendingRow } from './repo/pending';
export const PENDING_PAGE_SIZE = 50;
/** Eine Seite Zeilen und die zurückgehaltenen eigenen Produkte (abgeleitet, keine Kopie); `count` ist die Zahl hinter „Zu klären (n)“, `total` die aller Zeilen. */
export type PendingOverview = { rows: PendingRow[]; heldOwnProducts: OwnProduct[]; count: number; total: number; page: number; pages: number; pageSize: number };
/**
 * Ziel und Angaben beim Zuordnen; fehlende Angaben kommen aus der Zeile. Ohne Ziel gilt das Katalog-Objekt, das der Import schon
 * gefunden hatte (etwa bei Sprache wählen oder nicht erlaubter Variante).
 */
export type PendingTarget = { itemId?: string | null; ownProductId?: string | null; language?: string; variant?: string | null; condition?: string; quantity?: number;
  /** „Noch unterwegs“ (Spec Bestellt §2): die Eingabe entscheidet, ohne Angabe bleibt der Status der Zeile. Nur bei aktiven und bestellten Zeilen. */ ordered?: boolean };
/** `entry`: der angelegte oder zusammengeführte Posten (`null`, wenn die Verteilung einer Öffnung ihn mit einem gleichen zusammenlegte). */
export type PendingResult = { entry: Entry | null; merged: boolean };

export async function pendingOverview(ctx: UserContext, query: { page?: number } = {}): Promise<PendingOverview> {
  return collectionTransaction(ctx, scoped => {
    const total = pendingCount(scoped); const held = ownProducts(scoped).filter(p => p.reviewHeldAt !== null);
    const pages = Math.max(1, Math.ceil(total / PENDING_PAGE_SIZE));
    const page = Math.min(pages, Math.max(1, Math.trunc(Number(query.page)) || 1));
    return { rows: pendingRows(scoped, (page - 1) * PENDING_PAGE_SIZE, PENDING_PAGE_SIZE), heldOwnProducts: held, count: total + held.length, total, page, pages, pageSize: PENDING_PAGE_SIZE };
  });
}

function rowOf(scoped: UserContext, id: unknown): PendingRow {
  const row = typeof id === 'string' ? pendingRow(scoped, id) : undefined; if (!row) fail('NOT_FOUND');
  return row;
}
function assignSync(scoped: UserContext, row: PendingRow, target: PendingTarget): PendingResult {
  const ref = target.itemId || target.ownProductId ? { itemId: target.ownProductId ? null : target.itemId ?? null, ownProductId: target.ownProductId ?? null }
    : row.itemId ? { itemId: row.itemId, ownProductId: null } : fail('NOT_FOUND');
  const input: EntryInput = { ...ref, quantity: target.quantity ?? row.quantity, language: target.language ?? row.language ?? '',
    variant: target.variant !== undefined ? target.variant : row.variant, condition: target.condition ?? row.condition ?? '',
    purchaseMinor: row.purchaseMinor, purchaseCurrency: row.purchaseCurrency, purchaseDate: row.purchaseDate, folderId: row.folderId, note: row.note,
    gradeCompany: row.gradeCompany, gradeLabel: row.gradeLabel, gradeCert: row.gradeCert };
  validateEntry(input);
  const value = resolveInput(scoped, input);
  // Vor beiden Schreibwegen, auch im Inhalt einer Öffnung (Codeprüfung 02.11.2026).
  if (row.status === 'opened' && objectKind(scoped, value) !== 'sealed') fail('OPENED_STAYS_SEALED');
  if (target.ordered !== undefined && (!['active', 'ordered'].includes(row.status) || row.openedFromEntryId)) fail('ENTRY_NOT_ACTIVE');
  removePending(scoped, row.id);
  const state = target.ordered === undefined ? row.status : target.ordered ? 'ordered' : 'active';
  const status = state === row.status ? { status: row.status, statusAt: row.statusAt ?? (state === 'ordered' ? orderDay(row.purchaseDate) : null) }
    : { status: state, statusAt: state === 'ordered' ? orderDay(row.purchaseDate) : null };
  // Inhalt einer Öffnung: über den Öffnungsweg, damit der Einstand neu verteilt wird; der Preis aus dem Export zählt dort nicht.
  const parent = row.openedFromEntryId ? store.entry(scoped, row.openedFromEntryId) : undefined;
  if (parent?.status === 'opened') return { entry: addOpeningContentSync(scoped, parent.id, { ...input, purchaseMinor: undefined, purchaseCurrency: undefined }, status), merged: false };
  // Dubletten wie beim Eintragen: nur aktive Posten ohne Herkunft und ohne Preis von Hand werden zusammengeführt, und nur bei gleicher
  // Notiz; eine abweichende Notiz wird ein eigener Posten (Gegenlesen PR #61, Entscheid Orchestrator), so geht keine Notiz verloren.
  const duplicate = status.status === 'active'
    ? store.activeEntries(scoped).find(e => sameEntry(e, value) && e.note === value.note && e.openedFromEntryId === null && !e.purchaseManual) : undefined;
  if (duplicate) {
    const quantity = duplicate.quantity + value.quantity; validateEntry({ ...value, quantity });
    return { entry: store.changeEntry(scoped, duplicate.id, { quantity })!, merged: true };
  }
  store.takeRate(scoped, 'entry', collectionConfig().entryLimitPerHour);
  return { entry: store.insertEntry(scoped, { ...value, ...status }), merged: false };
}

/** „Zuordnen“: legt einen Posten mit den Angaben der Zeile an (Status bleibt) und entfernt die Zeile, in einer Transaktion. */
export async function assignPending(ctx: UserContext, id: string, target: PendingTarget = {}): Promise<PendingResult> {
  return collectionTransaction(ctx, scoped => assignSync(scoped, rowOf(scoped, id), target ?? {}));
}
/** „Sprache wählen“ (PKMN `CH`): Zuordnen zum schon gefundenen Objekt mit der gewählten Sprache. */
export async function choosePendingLanguage(ctx: UserContext, id: string, language: string): Promise<PendingResult> {
  return collectionTransaction(ctx, scoped => assignSync(scoped, rowOf(scoped, id), { language: typeof language === 'string' ? language : '' }));
}
/** Angaben beim eigenen Produkt; fehlende kommen aus der Zeile. Sprache, Zustand und Menge ergänzen, was die Zeile nicht hat. */
export type PendingOwnProductInput = { name?: string; category?: string; language?: string; condition?: string; quantity?: number };
/**
 * „Als eigenes Produkt anlegen“ (nur Sealed): privates eigenes Produkt mit Name, Art und Sprache der Zeile (zählt wie ein neues eigenes
 * Produkt), dann Zuordnen dorthin; alles in einer Transaktion.
 */
export async function pendingAsOwnProduct(ctx: UserContext, id: string, input: PendingOwnProductInput = {}): Promise<PendingResult & { ownProduct: OwnProduct }> {
  return collectionTransaction(ctx, scoped => {
    const row = rowOf(scoped, id);
    if (row.kind !== 'sealed') fail('NOT_ELIGIBLE');
    if (!row.gameId) fail('UNKNOWN_GAME');
    const manifest = gameManifest(row.gameId);
    if (!scoped.db!.select().from(catalogGame).where(eq(catalogGame.id, row.gameId)).get()?.enabled) fail('UNKNOWN_GAME');
    const name = validName(input?.name ?? row.name, 120); const category = input?.category ?? row.category ?? 'other'; validCategory(category);
    const language = input?.language ?? row.language ?? '';
    if (!manifest.languages.includes(language)) fail('INVALID_LANGUAGE');
    store.takeRate(scoped, 'product', collectionConfig().productLimitPerHour);
    const own = insertOwnProduct(scoped, { gameId: row.gameId, kind: 'sealed', name, category, languages: [language], setId: null, number: null, variants: [],
      rarity: null, editionNote: null, releaseDate: null, sourceRef: null });
    return { ...assignSync(scoped, row, { ownProductId: own.id, language, variant: null,
      ...(input?.condition !== undefined && { condition: input.condition }), ...(input?.quantity !== undefined && { quantity: input.quantity }) }), ownProduct: own };
  });
}
/** „Verwerfen“: entfernt die Zeile; eine fremde oder schon entfernte Zeile ist NOT_FOUND. */
export async function discardPending(ctx: UserContext, id: string): Promise<void> {
  collectionTransaction(ctx, scoped => { if (typeof id !== 'string' || !removePending(scoped, id)) fail('NOT_FOUND'); });
}
