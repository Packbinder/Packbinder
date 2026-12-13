import { and, asc, count, eq, inArray } from 'drizzle-orm';
import { monotonicFactory, ulid } from 'ulidx';
import type { UserContext } from '../../auth/types';
import { getRuntime } from '../../runtime';
import { accountRate, collectionEntry, collectionFolder, entryPhoto, ownProduct } from '../../db/schema/collection';
import type { Entry, EntryWrite, Folder } from '../types';
import { fail } from '../rules';

const database = (ctx: UserContext) => ctx.db ?? getRuntime().db;
// Posten-IDs steigen auch innerhalb einer Millisekunde: Anlagereihenfolge = Eingabereihenfolge (Gleichstand beim Verteilen, Spec Öffnen §2).
const entryId = monotonicFactory();
/**
 * Obergrenzen je Konto (Security-Check TCG-5, Durchgang 2, Entscheid Orchestrator): Zeilen in `collection_entry` aller Status und Ordner. Geprüft beim Anlegen in
 * derselben Transaktion; Wiederherstellen und die Import-Befehle schreiben an diesen Wegen vorbei und haben eigene Grenzen.
 */
export const ENTRY_ROWS_MAX = 100_000; export const FOLDERS_MAX = 1_000;
// Gezählt einmal je Transaktion, danach mitgeführt; Löschen verwirft den Stand. Schlüssel ist der Kontext der Transaktion: `collectionTransaction` legt je
// Lauf einen neuen an (die Verbindung selbst bleibt dieselbe). Außerhalb einer Transaktion wird jedes Mal gezählt.
const entryRows = new WeakMap<UserContext, number>();
const inTransaction = (ctx: UserContext) => !!ctx.db?.$client.inTransaction;
function entryRowCount(ctx: UserContext): number { return database(ctx).select({ n: count() }).from(collectionEntry).where(eq(collectionEntry.userId, ctx.userId)).get()!.n; }
function takeEntryRow(ctx: UserContext): void {
  const rows = (inTransaction(ctx) ? entryRows.get(ctx) : undefined) ?? entryRowCount(ctx);
  if (rows >= ENTRY_ROWS_MAX) fail('ENTRIES_FULL');
  if (inTransaction(ctx)) entryRows.set(ctx, rows + 1);
}
const forgetEntryRows = (ctx: UserContext) => { entryRows.delete(ctx); };
/** Aktive Posten des Kontos (Spec Öffnen §1); geöffnete und verkaufte bleiben außen vor. */
export function activeEntries(ctx: UserContext): Entry[] { return database(ctx).select().from(collectionEntry).where(and(eq(collectionEntry.userId, ctx.userId), eq(collectionEntry.status, 'active'))).all(); }
export function entry(ctx: UserContext, id: string): Entry | undefined { return database(ctx).select().from(collectionEntry).where(and(eq(collectionEntry.userId, ctx.userId), eq(collectionEntry.id, id))).get(); }
export function insertEntry(ctx: UserContext, input: EntryWrite): Entry {
  takeEntryRow(ctx);
  const now = new Date().toISOString();
  return database(ctx).insert(collectionEntry).values({ ...input, id: entryId(), userId: ctx.userId, note: input.note ?? '', createdAt: now, updatedAt: now, ownedSince: now }).returning().get();
}
/** `newPossession`: Objekt oder Variante ändern sich, der Besitzbeginn (`owned_since`) beginnt neu (Spec Preise §2). */
export function changeEntry(ctx: UserContext, id: string, patch: Partial<EntryWrite>, opts: { newPossession?: boolean } = {}): Entry | undefined {
  const now = new Date().toISOString();
  return database(ctx).update(collectionEntry).set({ ...patch, updatedAt: now, ...(opts.newPossession && { ownedSince: now }) }).where(and(eq(collectionEntry.id, id), eq(collectionEntry.userId, ctx.userId))).returning().get();
}
/** Inhalt einer eigenen Öffnung (Spec Öffnen §2), jeder Status, in Anlagereihenfolge. */
export function openingContent(ctx: UserContext, openingId: string): Entry[] {
  return database(ctx).select().from(collectionEntry).where(and(eq(collectionEntry.userId, ctx.userId), eq(collectionEntry.openedFromEntryId, openingId)))
    .orderBy(asc(collectionEntry.createdAt), asc(collectionEntry.id)).all();
}
/**
 * Teilt `quantity` Stück eines eigenen Postens in eine neue Zeile mit `patch` ab; der Rest bleibt in der alten Zeile. Die neue Zeile
 * übernimmt alle Merkmale und den Besitzbeginn (derselbe Besitz). Keine neue Zeile für die Stundengrenze (Öffnen, Rundung).
 */
export function splitEntry(ctx: UserContext, id: string, quantity: number, patch: Partial<EntryWrite>): Entry | undefined {
  const db = database(ctx); const row = entry(ctx, id);
  if (!row || !Number.isInteger(quantity) || quantity < 1 || quantity >= row.quantity) return undefined;
  takeEntryRow(ctx);
  const now = new Date().toISOString();
  db.update(collectionEntry).set({ quantity: row.quantity - quantity, updatedAt: now }).where(and(eq(collectionEntry.id, id), eq(collectionEntry.userId, ctx.userId))).run();
  const { id: _id, userId: _user, ...rest } = row; void _id; void _user;
  return db.insert(collectionEntry).values({ ...rest, ...patch, quantity, id: entryId(), userId: ctx.userId, createdAt: now, updatedAt: now }).returning().get();
}
/**
 * Fügt eigene Posten in `keepId` zusammen: Menge addiert, frühester Besitzbeginn; die übrigen werden gelöscht. Ein Posten mit eigenem
 * Foto wird nie gelöscht (Datei und Zeile hängen an seiner ID, Codeprüfung 02.11.2026): er bleibt getrennt stehen.
 */
export function mergeEntries(ctx: UserContext, keepId: string, removeIds: string[]): Entry | undefined {
  const db = database(ctx); const keep = entry(ctx, keepId); if (!keep) return undefined;
  const withPhoto = removeIds.length ? new Set(db.select({ id: entryPhoto.entryId }).from(entryPhoto)
    .where(and(eq(entryPhoto.userId, ctx.userId), inArray(entryPhoto.entryId, removeIds))).all().map(r => r.id)) : new Set<string>();
  const others = removeIds.length ? db.select().from(collectionEntry).where(and(eq(collectionEntry.userId, ctx.userId), inArray(collectionEntry.id, removeIds))).all()
    .filter(o => !withPhoto.has(o.id)) : [];
  if (!others.length) return keep;
  forgetEntryRows(ctx);
  db.delete(collectionEntry).where(and(eq(collectionEntry.userId, ctx.userId), inArray(collectionEntry.id, others.map(o => o.id)))).run();
  const ownedSince = [keep, ...others].map(r => r.ownedSince).sort()[0];
  return db.update(collectionEntry).set({ quantity: keep.quantity + others.reduce((sum, o) => sum + o.quantity, 0), ownedSince, updatedAt: new Date().toISOString() })
    .where(and(eq(collectionEntry.id, keepId), eq(collectionEntry.userId, ctx.userId))).returning().get();
}
export function removeEntry(ctx: UserContext, id: string): boolean { forgetEntryRows(ctx); return database(ctx).delete(collectionEntry).where(and(eq(collectionEntry.id, id), eq(collectionEntry.userId, ctx.userId))).run().changes > 0; }
export function folders(ctx: UserContext): Folder[] { return database(ctx).select().from(collectionFolder).where(eq(collectionFolder.userId, ctx.userId)).all(); }
export function folder(ctx: UserContext, id: string): Folder | undefined { return database(ctx).select().from(collectionFolder).where(and(eq(collectionFolder.id, id), eq(collectionFolder.userId, ctx.userId))).get(); }
export function insertFolder(ctx: UserContext, name: string): Folder {
  if (database(ctx).select({ n: count() }).from(collectionFolder).where(eq(collectionFolder.userId, ctx.userId)).get()!.n >= FOLDERS_MAX) fail('FOLDERS_FULL');
  return database(ctx).insert(collectionFolder).values({ id: ulid(), userId: ctx.userId, name, nameKey: name.toLowerCase(), createdAt: new Date().toISOString() }).returning().get(); }
export function changeFolder(ctx: UserContext, id: string, name: string): Folder | undefined { return database(ctx).update(collectionFolder).set({ name, nameKey: name.toLowerCase() }).where(and(eq(collectionFolder.id, id), eq(collectionFolder.userId, ctx.userId))).returning().get(); }
export function removeFolder(ctx: UserContext, id: string): boolean { return database(ctx).delete(collectionFolder).where(and(eq(collectionFolder.id, id), eq(collectionFolder.userId, ctx.userId))).run().changes > 0; }
export function privateProduct(ctx: UserContext, id: string) { return database(ctx).select().from(ownProduct).where(and(eq(ownProduct.id, id), eq(ownProduct.userId, ctx.userId))).get(); }
type RateKind = 'entry' | 'product' | 'confirm' | 'photo' | 'correction';
function rate(ctx: UserContext, kind: RateKind) {
  const db = database(ctx); const window = new Date().toISOString().slice(0, 13);
  const key = and(eq(accountRate.userId, ctx.userId), eq(accountRate.kind, kind), eq(accountRate.window, window));
  return { db, window, key, current: db.select().from(accountRate).where(key).get() };
}
/** Prüft die Stundengrenze, ohne zu zählen: vor teurer Vorarbeit, deren Ergebnis erst entscheidet, ob gezählt wird (#101). */
export function checkRate(ctx: UserContext, kind: RateKind, limit: number): void {
  if ((rate(ctx, kind).current?.count ?? 0) >= limit) fail('RATE_LIMITED');
}
export function takeRate(ctx: UserContext, kind: RateKind, limit: number): void {
  const { db, window, key, current } = rate(ctx, kind);
  if ((current?.count ?? 0) >= limit) fail('RATE_LIMITED');
  if (current) db.update(accountRate).set({ count: current.count + 1 }).where(key).run();
  else db.insert(accountRate).values({ userId: ctx.userId, kind, window, count: 1 }).run();
}
