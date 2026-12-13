import { eq } from 'drizzle-orm';
import type { UserContext } from '../../auth/types';
import { getRuntime } from '../../runtime';
import { user } from '../../db/schema/auth';
import { collectionEntry, collectionFolder, importPending, orderImportKey, ownProduct, accountState, wishlistItem } from '../../db/schema/collection';
import { collectionSnapshot } from '../../db/schema/pricing';
import { catalogItem, catalogSet, catalogSourceKey, catalogSetKey, catalogPackageState } from '../../db/schema/catalog';
import { userTables } from '../../userdata/registry';
import { fail } from '../../collection/rules';
import type { SetDescriptor, ItemDescriptor } from '../format';
import type { AddonRow } from '../../addons/types';
import type { ImportManifest } from '../import-manifest';
const database = (ctx: UserContext) => ctx.db ?? getRuntime().db;
export function exchangeData(ctx: UserContext) {
  const db = database(ctx);
  const account = db.select({ name: user.name, country: user.country, locale: user.locale }).from(user).where(eq(user.id, ctx.userId)).get();
  if (!account) fail('NOT_FOUND');
  const sections = new Map(userTables().filter(t => 'section' in t.exchange).map(t => [t.table, 'section' in t.exchange ? t.exchange.section : '']));
  for (const [table, section] of sections) if (!['user', 'collection_entry', 'own_product', 'collection_folder', 'collection_snapshot', 'user_theme', 'user_preference', 'idea_vote', 'idea_proposal', 'import_pending', 'order_import_key', 'wishlist_item', 'account_value_rule'].includes(table) && !section.startsWith('addons.')) throw new Error(`Unbekannter Exportabschnitt: ${section}`);
  const entries = db.select().from(collectionEntry).where(eq(collectionEntry.userId, ctx.userId)).all();
  const ownProducts = db.select().from(ownProduct).where(eq(ownProduct.userId, ctx.userId)).all();
  const addons: Record<string, Record<string, AddonRow[]>> = Object.create(null);
  for (const t of userTables()) if ('section' in t.exchange && t.exchange.section.startsWith('addons.') && 'column' in t.match) {
    const [, addonId, table] = t.exchange.section.split('.');
    const rows = db.$client.prepare(`SELECT * FROM "${t.table}" WHERE "${t.match.column}" = ? ORDER BY id`).all(ctx.userId) as AddonRow[];
    (addons[addonId] ??= Object.create(null))[table] = rows.map(row => Object.fromEntries(Object.entries(row).filter(([key]) => key !== ('column' in t.match ? t.match.column : ''))));
  }
  return { account: { ...account, locale: account.locale ?? 'de' }, entries,
    folders: db.select().from(collectionFolder).where(eq(collectionFolder.userId, ctx.userId)).all(), ownProducts,
    snapshots: db.select().from(collectionSnapshot).where(eq(collectionSnapshot.userId, ctx.userId)).all(), addons,
    pending: db.select().from(importPending).where(eq(importPending.userId, ctx.userId)).all(),
    orderKeys: db.select({ key: orderImportKey.key, createdAt: orderImportKey.createdAt }).from(orderImportKey).where(eq(orderImportKey.userId, ctx.userId)).all() };
}
/** Marker, Manifest und die Tabellen mit Inhalt (`contents`, wie `accountContents`); `empty` ohne jeden Inhalt. */
export function accountRestoreState(ctx: UserContext): { marker: string | null; empty: boolean; contents: string[]; manifest: ImportManifest | null } {
  const db = database(ctx);
  const state = db.select().from(accountState).where(eq(accountState.userId, ctx.userId)).get(); const contents = accountContents(ctx);
  return { marker: state?.restoredExportId ?? null, empty: contents.length === 0, contents, manifest: state?.importManifest ?? null };
}
/** Manifest des Konto-Imports am Konto ablegen (Plan Öffnen B2); läuft nach `writeRestored` in derselben Transaktion. */
export function saveImportManifest(ctx: UserContext, manifest: ImportManifest): void {
  database(ctx).update(accountState).set({ importManifest: manifest }).where(eq(accountState.userId, ctx.userId)).run();
}
/** Entfernt Liste „Zu klären“, Posten, eigene Produkte und Ordner des Kontos (Ersetzen eines Imports, Plan Öffnen B2); Themes und Tagesstände bleiben. */
export function removeImportedContent(ctx: UserContext): void {
  const db = database(ctx);
  db.delete(importPending).where(eq(importPending.userId, ctx.userId)).run();
  db.delete(collectionEntry).where(eq(collectionEntry.userId, ctx.userId)).run();
  db.delete(ownProduct).where(eq(ownProduct.userId, ctx.userId)).run();
  db.delete(collectionFolder).where(eq(collectionFolder.userId, ctx.userId)).run();
}
/** Exportierte Nutzertabellen, in denen das Konto Zeilen hat (Leerprüfung des Wiederherstellens und des Konto-Imports). */
export function accountContents(ctx: UserContext): string[] {
  const db = database(ctx);
  // Nur die bloße Theme-Wahl zählt nicht als Inhalt; eigene Themes (auch „Eigene Farben“) schon (Nachbesserung PR #41).
  // Stimmen und Vorschläge zu Ideen auch nicht: sie kollidieren mit nichts aus dem Export (Plan Umzug I1). Der Abschlag ist eine Kontoeinstellung.
  return userTables().filter(t => 'section' in t.exchange && !['account', 'ideas', 'valueRules'].includes(t.exchange.section) && t.table !== 'user_preference').filter(t => {
    if (!('column' in t.match)) return true;
    return !!db.$client.prepare(`SELECT 1 FROM "${t.table}" WHERE "${t.match.column}" = ? LIMIT 1`).get(ctx.userId);
  }).map(t => t.table).sort();
}
// Nutzertabellen außerhalb des Exports, die ein Ersetzen unverändert übersteht: Anmeldung, Zähler, Marker, Kontoeinstellungen und
// Instanzvorgänge (Bestätigungen, Anträge auf Fotofreigabe mit eigener Kopie). Jede andere, auch eine künftige, blockiert das Ersetzen.
const SURVIVE_REPLACE = new Set(['session', 'account', 'passkey', 'verification', 'account_rate', 'account_state', 'account_currency', 'catalog_confirmation', 'photo_release']);
/**
 * Nicht exportierte Nutzertabellen mit Zeilen des Kontos, die ein Ersetzen verlöre (etwa `entry_photo`, per Fremdschlüssel am Posten);
 * getrennt von der Export-Auswahl in `accountContents` (Codeprüfung 02.11.2026).
 */
export function unexportedContents(ctx: UserContext): string[] {
  const db = database(ctx);
  return userTables().filter(t => !('section' in t.exchange) && !SURVIVE_REPLACE.has(t.table) && 'column' in t.match)
    .filter(t => 'column' in t.match && !!db.$client.prepare(`SELECT 1 FROM "${t.table}" WHERE "${t.match.column}" = ? LIMIT 1`).get(ctx.userId))
    .map(t => t.table).sort();
}
export function setDescriptor(ctx: UserContext, id: string | null): SetDescriptor | null {
  if (!id) return null; const db = database(ctx); const set = db.select().from(catalogSet).where(eq(catalogSet.id, id)).get();
  if (!set) return null;
  return { id: set.id, code: set.code, nameEn: set.nameEn, nameDe: set.nameDe, keys: db.select({ source: catalogSetKey.source, externalId: catalogSetKey.externalId }).from(catalogSetKey).where(eq(catalogSetKey.setId, set.id)).all() };
}
export function itemDescriptor(ctx: UserContext, id: string): ItemDescriptor | null {
  const db = database(ctx); const item = db.select().from(catalogItem).where(eq(catalogItem.id, id)).get(); if (!item) return null;
  return { id: item.id, gameId: item.gameId, kind: item.kind, set: setDescriptor(ctx, item.setId), number: item.number, nameEn: item.nameEn, nameDe: item.nameDe,
    variants: item.variants, languages: item.languages, category: item.category, rarity: item.rarity, editionNote: item.editionNote, releaseDate: item.releaseDate,
    keys: db.select({ source: catalogSourceKey.source, externalId: catalogSourceKey.externalId }).from(catalogSourceKey).where(eq(catalogSourceKey.itemId, id)).all() };
}
export function packageVersions(ctx: UserContext): Record<string, string> {
  return Object.fromEntries(database(ctx).select().from(catalogPackageState).where(eq(catalogPackageState.status, 'complete')).all().map(s => [s.gameId, s.version]));
}
export function writeRestored(ctx: UserContext, data: {
  folders: (typeof collectionFolder.$inferInsert)[]; ownProducts: (typeof ownProduct.$inferInsert)[];
  entries: (typeof collectionEntry.$inferInsert)[]; snapshots: (typeof collectionSnapshot.$inferInsert)[];
  /** Liste „Zu klären“ (Nachtrag Abgleich §2); nach den Posten geschrieben, weil sie auf Öffnungen verweisen kann. */
  pending?: (typeof importPending.$inferInsert)[];
  /** Verarbeitete Kennungen eines Bestell-Imports (Spec Bestellungen §2), mit ihrem ursprünglichen Zeitpunkt. */
  orderKeys?: { key: string; createdAt: string }[];
  /** Wünsche (Spec Wunschliste §1); nur solche, deren Objekt das Ziel kennt. */
  wishes?: (typeof wishlistItem.$inferInsert)[];
  // Ohne `account` bleiben Name, Land und Sprache (Konto-Import); `exportId` ist der dauerhafte Marker.
  account?: { name: string; country: string; locale: 'de' | 'en' }; exportId: string;
}): void {
  const db = database(ctx);
  // Never trust a supplied owner, even on these internal shapes.
  for (const folder of data.folders) db.insert(collectionFolder).values({ ...folder, userId: ctx.userId }).run();
  for (const product of data.ownProducts) db.insert(ownProduct).values({ ...product, userId: ctx.userId }).run();
  // Besitzbeginn ist der Zeitpunkt des Wiederherstellens, nie ein Wert aus der Datei (Spec Preise §2).
  const restoredAt = new Date().toISOString();
  for (const entry of data.entries) db.insert(collectionEntry).values({ ...entry, userId: ctx.userId, ownedSince: restoredAt }).run();
  for (const row of data.pending ?? []) db.insert(importPending).values({ ...row, userId: ctx.userId }).run();
  for (const { key, createdAt } of data.orderKeys ?? []) db.insert(orderImportKey).values({ userId: ctx.userId, key, createdAt }).run();
  for (const wish of data.wishes ?? []) db.insert(wishlistItem).values({ ...wish, userId: ctx.userId }).run();
  for (const snapshot of data.snapshots) db.insert(collectionSnapshot).values({ ...snapshot, userId: ctx.userId, origin: 'restored' }).run();
  if (data.account) db.update(user).set(data.account).where(eq(user.id, ctx.userId)).run();
  db.insert(accountState).values({ userId: ctx.userId, restoredExportId: data.exportId }).onConflictDoUpdate({ target: accountState.userId, set: { restoredExportId: data.exportId } }).run();
}
