import { addRestoreMapping } from '../../collection/repo/photos';
import { and, eq } from 'drizzle-orm';
import { ulid } from 'ulidx';
import { knownCurrencies } from '../../pricing/currency';
import type { UserContext } from '../../auth/types';
import { catalogItem, catalogSet, catalogSourceKey, catalogSetKey, catalogPackageState } from '../../db/schema/catalog';
import type { collectionEntry, collectionFolder, importPending, ownProduct, wishlistItem } from '../../db/schema/collection';
import { gameModules } from '../../modules/games';
import { compareVersion } from '../../catalog/package-format';
import { resolveCatalogIdSync, packageIdsForKeys } from '../../catalog/ids';
import { fail, gameManifest, gradeOf, validCategory, validDate, validName, validUrl, validateEntry, validateOpeningTree, validateTraits } from '../../collection/rules';
import { registeredAddons } from '../../addons/registry';
import type { CollectionExport, ItemDescriptor, SetDescriptor } from '../format';
import { accountRestoreState, writeRestored } from './data';
import { restoreThemes } from '../../themes/themes';
import { restoreIdeas } from '../../ideas/ideas';
import { restoreValueRules } from '../../pricing/value-rules';
import { restorePriceAlerts } from '../../pricing/alerts';
import { restoreMonthlyReport } from '../../pricing/monthly-report';

// Called only inside the single BEGIN IMMEDIATE of restoreCollection.
export function restoreData(ctx: UserContext, doc: CollectionExport): { warnings: string[]; wishlistDropped?: number } {
  const db = ctx.db!; const state = accountRestoreState(ctx);
  if (state.marker) fail('ALREADY_RESTORED');
  if (!state.empty) fail('ACCOUNT_NOT_EMPTY');
  const warnings = Object.keys(doc).filter(k => !['format', 'version', 'exportId', 'createdAt', 'instance', 'account', 'items', 'folders', 'entries', 'ownProducts', 'snapshots', 'addons', 'themes', 'ideas', 'pending', 'orderImportKeys', 'wishlist', 'valueRules', 'priceAlerts', 'monthlyReport'].includes(k)).map(k => `unknown-section:${k}`);
  const games = new Set([...doc.items.map(i => i.gameId), ...doc.ownProducts.map(p => p.gameId), ...doc.snapshots.map(s => s.gameId), ...Object.keys(doc.instance.packageVersions)]);
  for (const game of games) gameManifest(game);
  const older: string[] = [];
  for (const game of games) {
    const target = db.select().from(catalogPackageState).where(eq(catalogPackageState.gameId, game)).get();
    if (target?.status === 'importing') fail('PACKAGE_IMPORTING');
    const exported = doc.instance.packageVersions[game];
    if (exported && (!target || compareVersion(target.version, exported) < 0)) older.push(game);
  }
  if (older.length) fail('PACKAGE_OLDER', { games: older });
  const uniqueIds = (values: { id: string }[]) => { if (new Set(values.map(v => v.id)).size !== values.length) fail('INVALID_EXPORT'); };
  for (const rows of [doc.folders, doc.entries, doc.ownProducts, doc.items]) uniqueIds(rows);
  const snapshotKeys = doc.snapshots.map(s => JSON.stringify([s.day, s.gameId, s.kind]));
  if (new Set(snapshotKeys).size !== snapshotKeys.length) fail('INVALID_EXPORT');
  const folderIds = new Map(doc.folders.map(f => [f.id, ulid()]));
  const productIds = new Map(doc.ownProducts.map(p => [p.id, `u_${ulid()}`]));
  const entryIds = new Map(doc.entries.map(e => [e.id, ulid()]));
  const folders: (typeof collectionFolder.$inferInsert)[] = doc.folders.map(f => ({ ...f, id: folderIds.get(f.id)!, userId: ctx.userId, name: validName(f.name, 60), nameKey: f.name.trim().toLowerCase() }));
  if (new Set(folders.map(f => f.nameKey)).size !== folders.length) fail('FOLDER_EXISTS');
  const matchSet = (gameId: string, set: SetDescriptor | null): string | null => {
    if (!set) return null;
    const direct = resolveCatalogIdSync(db, set.id, 'set');
    if (direct && db.select().from(catalogSet).where(eq(catalogSet.id, direct)).get()?.gameId === gameId) return direct;
    const candidates = packageIdsForKeys(db, 'set', gameId, set.keys);
    for (const k of set.keys) { const row = db.select().from(catalogSetKey).where(and(eq(catalogSetKey.source, k.source), eq(catalogSetKey.externalId, k.externalId))).get(); if (row) candidates.add(resolveCatalogIdSync(db, row.setId, 'set') ?? row.setId); }
    const known = [...candidates].filter(id => db.select().from(catalogSet).where(eq(catalogSet.id, id)).get()?.gameId === gameId);
    return known.length === 1 ? known[0] : null;
  };
  const products: (typeof ownProduct.$inferInsert)[] = doc.ownProducts.map(p => {
    const manifest = gameManifest(p.gameId);
    if (p.kind === 'sealed') validCategory(p.category);
    if (p.languages.some(l => !manifest.languages.includes(l))) fail('INVALID_LANGUAGE');
    if (p.variants.some(v => !manifest.variants.some(a => a.id === v)) || p.kind === 'card' && !p.variants.length || p.kind === 'sealed' && p.variants.length) fail('INVALID_VARIANT');
    validDate(p.releaseDate, new Date(), false); if (p.sourceRef?.url) validUrl(p.sourceRef.url);
    const { set: _set, reviewHeld, ...rest } = p; void _set;
    const setId = matchSet(p.gameId, p.set);
    const restoredItem = p.restoredItem ?? (p.set && !setId ? { id: p.id, gameId: p.gameId, kind: p.kind, set: p.set,
      number: p.number, nameEn: p.name, nameDe: null, variants: p.variants, languages: p.languages, category: p.category,
      rarity: p.rarity, editionNote: p.editionNote, releaseDate: p.releaseDate,
      keys: p.sourceRef?.externalId ? [{ source: p.sourceRef.source, externalId: p.sourceRef.externalId }] : [] } : null);
    return { ...rest, id: productIds.get(p.id)!, userId: ctx.userId, setId, restoredItem, reviewHeldAt: reviewHeld ? new Date().toISOString() : null,
      state: 'private', promotedItemId: null, sourceRef: p.sourceRef ? { ...p.sourceRef, evidence: 'none' as const } : null };
  });
  const ownById = new Map(products.map(p => [p.id, p]));
  const promotedProducts = new Map(doc.ownProducts.filter(p => p.promotedItemId).map(p => [p.promotedItemId!, ownById.get(productIds.get(p.id)!)!]));
  const targets = new Map<string, { itemId: string | null; ownProductId: string | null; traits: { gameId: string; kind: string; variants: string[] | null; languages: string[] | null } }>();
  const itemById = new Map(doc.items.map(i => [i.id, i]));
  // Katalog-Objekt zu einem Eintrag der Datei: direkt, über Alias oder über eindeutige Schlüssel.
  const catalogIdFor = (item: ItemDescriptor) => {
    let id = resolveCatalogIdSync(db, item.id);
    if (!id) {
      const candidates = packageIdsForKeys(db, 'item', item.gameId, item.keys);
      for (const k of item.keys) { const key = db.select().from(catalogSourceKey).where(and(eq(catalogSourceKey.source, k.source), eq(catalogSourceKey.externalId, k.externalId))).get(); if (key) candidates.add(resolveCatalogIdSync(db, key.itemId) ?? key.itemId); }
      const known = [...candidates].filter(id => { const row = db.select().from(catalogItem).where(eq(catalogItem.id, id)).get(); return row?.gameId === item.gameId && row.kind === item.kind; });
      if (known.length === 1) id = known[0];
    }
    return id;
  };
  const targetFor = (item: ItemDescriptor) => {
    const cached = targets.get(item.id); if (cached) return cached;
    const id = catalogIdFor(item);
    const catalog = id ? db.select().from(catalogItem).where(eq(catalogItem.id, id)).get() : undefined;
    if (catalog && (catalog.gameId !== item.gameId || catalog.kind !== item.kind)) fail('NOT_FOUND');
    if (catalog) { const result = { itemId: catalog.id, ownProductId: null, traits: catalog }; targets.set(item.id, result); return result; }
    const restored = promotedProducts.get(item.id);
    if (restored) {
      if (restored.gameId !== item.gameId || restored.kind !== item.kind) fail('NOT_FOUND');
      restored.restoredItem = item;
      const result = { itemId: null, ownProductId: restored.id, traits: { gameId: restored.gameId, kind: restored.kind, variants: restored.variants ?? [], languages: restored.languages ?? [] } };
      targets.set(item.id, result); return result;
    }
    const productId = `u_${ulid()}`; const manifest = gameManifest(item.gameId);
    const variants = item.variants ?? []; const languages = item.languages?.length ? item.languages : manifest.languages;
    if (item.kind === 'sealed') validCategory(item.category);
    if (item.kind === 'card' && (!variants.length || variants.some(v => !manifest.variants.some(a => a.id === v)))) fail('INVALID_VARIANT');
    if (languages.some(l => !manifest.languages.includes(l))) fail('INVALID_LANGUAGE');
    const source = item.keys[0];
    products.push({ id: productId, userId: ctx.userId, gameId: item.gameId, kind: item.kind, name: validName(item.nameEn || item.nameDe || '', 120),
      category: item.category, languages, variants, setId: matchSet(item.gameId, item.set), number: item.number, rarity: item.rarity,
      editionNote: item.editionNote, releaseDate: item.releaseDate, createdAt: doc.createdAt, state: 'private', promotedItemId: null,
      sourceRef: source ? { ...source, evidence: 'none' } : null, restoredItem: item });
    const result = { itemId: null, ownProductId: productId, traits: { ...item, variants, languages } }; targets.set(item.id, result); return result;
  };
  // Validate and map every descriptor, including products no longer directly referenced by an entry.
  for (const item of doc.items) { validDate(item.releaseDate, new Date(), false); targetFor(item); }
  const entries: (typeof collectionEntry.$inferInsert)[] = doc.entries.map(entry => {
    validateEntry(entry);
    if (!knownCurrencies().includes(entry.purchaseCurrency)) fail('INVALID_CURRENCY');
    let target;
    if (entry.itemId) { const item = itemById.get(entry.itemId); if (!item) fail('NOT_FOUND'); target = targetFor(item); }
    else {
      const productId = entry.ownProductId ? productIds.get(entry.ownProductId) : null;
      const product = productId ? ownById.get(productId) : undefined; if (!product) fail('NOT_FOUND');
      target = { itemId: null, ownProductId: product.id, traits: { gameId: product.gameId, kind: product.kind, variants: product.variants, languages: product.languages } };
    }
    validateTraits(entry, target.traits);
    const folderId = entry.folderId ? folderIds.get(entry.folderId) : null; if (entry.folderId && !folderId) fail('NOT_FOUND');
    if (entry.viaOwnProductId && !productIds.has(entry.viaOwnProductId)) fail('NOT_FOUND');
    validDate(entry.statusAt, new Date(), false);
    // Verkaufsfelder nur an verkauften Posten und in einer bekannten Währung (Spec Verkaufen §1); fehlen sie, bleibt der Verkauf unbekannt.
    const sale = { saleMinor: entry.saleMinor ?? null, saleCurrency: entry.saleCurrency ?? null, saleFeesMinor: entry.saleFeesMinor ?? null, salePlatform: entry.salePlatform?.trim() || null };
    if ((entry.status ?? 'active') !== 'sold' && Object.values(sale).some(v => v !== null)) fail('INVALID_EXPORT');
    if (sale.saleCurrency !== null && !knownCurrencies().includes(sale.saleCurrency)) fail('INVALID_CURRENCY');
    // Herkunft nur innerhalb dieser Datei (neue IDs); fremde Verweise bleiben unauflösbar und brechen unten ab.
    const openedFromEntryId = entry.openedFromEntryId ? entryIds.get(entry.openedFromEntryId) ?? entry.openedFromEntryId : null;
    const { photo: _photo, ...fields } = entry; void _photo;
    return { ...fields, id: entryIds.get(entry.id)!, userId: ctx.userId, itemId: target.itemId, ownProductId: target.ownProductId, folderId, viaOwnProductId: null,
      status: entry.status ?? 'active', statusAt: entry.statusAt ?? null, openedFromEntryId, purchaseManual: entry.purchaseManual ?? false, ...sale, ...gradeOf(entry) };
  });
  const kinds = new Map(doc.entries.map(e => [entryIds.get(e.id)!, (e.itemId ? itemById.get(e.itemId)!.kind : ownById.get(productIds.get(e.ownProductId!)!)!.kind) as 'card' | 'sealed']));
  validateOpeningTree(entries.map(e => ({ id: e.id!, status: e.status!, kind: kinds.get(e.id!)!, openedFromEntryId: e.openedFromEntryId ?? null })));
  // Eltern vor ihrem Inhalt schreiben, damit jeder Verweis beim Einfügen schon gilt.
  // Tiefe je Posten einmal (der Baum ist oben geprüft: ohne Zyklus, höchstens `MAX_OPENING_DEPTH` tief).
  const byNewId = new Map(entries.map(e => [e.id!, e])); const depths = new Map<string, number>();
  const depth = (id: string | null | undefined): number => {
    const parent = id ? byNewId.get(id) : undefined; if (!parent) return 0;
    let known = depths.get(id!); if (known === undefined) { known = 1 + depth(parent.openedFromEntryId); depths.set(id!, known); } return known;
  };
  entries.sort((x, y) => depth(x.openedFromEntryId) - depth(y.openedFromEntryId));
  for (const snapshot of doc.snapshots) { validDate(snapshot.day, new Date(), false); validDate(snapshot.priceDay, new Date(), false); }
  // Liste „Zu klären“ (Nachtrag Abgleich §2): neue IDs, Ordner und Herkunft aus dieser Datei (Herkunft nur auf eine geöffnete Zeile),
  // ein Objekt nur, wenn es hier ein Katalog-Objekt ist.
  uniqueIds(doc.pending ?? []);
  const pending: (typeof importPending.$inferInsert)[] = (doc.pending ?? []).map(p => {
    if (p.gameId !== null) gameManifest(p.gameId);
    if (!knownCurrencies().includes(p.purchaseCurrency)) fail('INVALID_CURRENCY');
    validDate(p.purchaseDate, new Date(), false); validDate(p.statusAt, new Date(), false);
    const folderId = p.folderId ? folderIds.get(p.folderId) : null; if (folderId === undefined) fail('NOT_FOUND');
    const parent = p.openedFromEntryId ? byNewId.get(entryIds.get(p.openedFromEntryId!) ?? '') : null;
    if (parent === undefined || parent && (parent.status !== 'opened' || p.status === 'ordered')) fail('INVALID_EXPORT');
    let itemId: string | null = null;
    if (p.itemId) { const item = itemById.get(p.itemId); if (!item) fail('NOT_FOUND'); itemId = targetFor(item).itemId; }
    // Grading der Zeile wie am Posten (Spec Grading §1); ein Fehler fiele sonst erst beim Zuordnen auf.
    const grade = gradeOf(p); if (p.kind !== 'card' && grade.gradeCompany !== null) fail('NOT_GRADABLE');
    return { ...p, ...grade, id: ulid(), userId: ctx.userId, folderId, openedFromEntryId: parent?.id ?? null, itemId };
  });
  // Kennungen eines Bestell-Imports (Spec Bestellungen §2) gelten je Konto; doppelte in einer Datei sind ein manipulierter Export.
  const orderKeys = doc.orderImportKeys ?? [];
  if (new Set(orderKeys.map(k => k.key)).size !== orderKeys.length) fail('INVALID_EXPORT');
  // Wunschliste (Spec Wunschliste §1): nur Objekte, die das Ziel kennt; der Rest fällt weg und wird gezählt. Merkmale, die das Objekt
  // hier nicht kennt, werden „egal“; treffen sich zwei Wünsche dabei, bleibt der ältere.
  uniqueIds(doc.wishlist?.rows ?? []);
  const wishItems = new Map((doc.wishlist?.items ?? []).map(i => [i.id, i]));
  let wishlistDropped = 0; const wishKeys = new Set<string>();
  const wishes: (typeof wishlistItem.$inferInsert)[] = [];
  for (const row of [...(doc.wishlist?.rows ?? [])].sort((x, y) => x.createdAt.localeCompare(y.createdAt))) {
    const descriptor = wishItems.get(row.itemId); if (!descriptor) fail('INVALID_EXPORT');
    const targetMinor = row.targetMinor ?? null; const targetCurrency = row.targetCurrency ?? null;
    if ((targetMinor === null) !== (targetCurrency === null)) fail('INVALID_EXPORT');
    if (targetCurrency !== null && !knownCurrencies().includes(targetCurrency)) fail('INVALID_CURRENCY');
    const itemId = catalogIdFor(descriptor);
    const catalog = itemId ? db.select().from(catalogItem).where(eq(catalogItem.id, itemId)).get() : undefined;
    const manifest = gameModules().find(g => g.manifest.id === catalog?.gameId)?.manifest;
    if (!catalog || !manifest || catalog.gameId !== descriptor.gameId || catalog.kind !== descriptor.kind) { wishlistDropped++; continue; }
    const languages = catalog.languages?.length ? catalog.languages : manifest.languages;
    const variant = catalog.kind === 'card' && row.variant && catalog.variants?.includes(row.variant) ? row.variant : null;
    const language = row.language && languages.includes(row.language) ? row.language : null;
    const key = JSON.stringify([catalog.id, variant, language]); if (wishKeys.has(key)) continue;
    wishKeys.add(key);
    wishes.push({ id: ulid(), userId: ctx.userId, itemId: catalog.id, variant, language, note: row.note, createdAt: row.createdAt, targetMinor, targetCurrency });
  }
  // Themes laufen durch dieselbe Prüfung wie ein Hochladen (Spec §4.3, §8.5); ein ungültiges bricht alles ab.
  if (doc.themes) restoreThemes(ctx, doc.themes);
  restoreValueRules(ctx, doc.valueRules, doc.entries.map(entry => entry.language));
  restorePriceAlerts(ctx, doc.priceAlerts);
  restoreMonthlyReport(ctx, doc.monthlyReport);
  if (doc.ideas) warnings.push(...restoreIdeas(ctx, doc.ideas));
  writeRestored(ctx, { folders, ownProducts: products, entries, pending, orderKeys, wishes, snapshots: doc.snapshots.map(s => ({ ...s, userId: ctx.userId, origin: 'restored' })), account: doc.account, exportId: doc.exportId });
  // Fotos kommen im zweiten Schritt als ZIP (Spec Bilder B4): die Abbildung alt → neu bleibt dafür am Konto, solange Fotos offen sind.
  addRestoreMapping(ctx, doc.entries.filter(e => e.photo).map(e => ({ oldEntryId: e.id, newEntryId: entryIds.get(e.id)! })));

  const addonTables = registeredAddons().flatMap(({ addon }) => addon.manifest.tables.map(t => ({ ...t, addonId: addon.manifest.id })));
  const addonMaps = new Map<string, Map<string, string>>();
  for (const [addon, tables] of Object.entries(doc.addons)) for (const [table, rows] of Object.entries(tables)) {
    if (!addonTables.some(t => t.addonId === addon && t.name === table)) { warnings.push(`unknown-addon-table:${addon}.${table}`); continue; }
    if (rows.some(r => typeof r.id !== 'string' || !r.id) || new Set(rows.map(r => r.id)).size !== rows.length) fail('INVALID_EXPORT');
    addonMaps.set(table, new Map(rows.map(r => [String(r.id), ulid()])));
  }
  // New IDs are assigned first, then FK references remapped, even across addon tables.
  // Defer FK validation to COMMIT so declaration order cannot break a valid graph.
  db.$client.pragma('defer_foreign_keys = ON');
  for (const table of addonTables) {
    const rows = doc.addons[table.addonId]?.[table.name] ?? []; const ids = addonMaps.get(table.name);
    if (!ids) continue;
    const columns = new Set((db.$client.pragma(`table_info("${table.name}")`) as {name:string}[]).map(c => c.name));
    const fks = db.$client.pragma(`foreign_key_list("${table.name}")`) as { table: string; from: string; to: string }[];
    for (const row of rows) {
      const data = { ...row, id: ids.get(String(row.id))!, [table.userColumn]: ctx.userId };
      if (Object.keys(data).some(k => !columns.has(k))) fail('INVALID_EXPORT');
      for (const fk of fks) {
        const value = data[fk.from]; if (value == null) continue;
        if (fk.table === 'user') { if (fk.from !== table.userColumn) fail('NOT_FOUND'); data[fk.from] = ctx.userId; continue; }
        const map = fk.table === 'collection_entry' ? entryIds : fk.table === 'collection_folder' ? folderIds : fk.table === 'own_product' ? productIds : addonMaps.get(fk.table);
        if (map) { const mapped = map.get(String(value)); if (!mapped) fail('NOT_FOUND'); data[fk.from] = mapped; }
        else if (fk.table === 'catalog_item') { const item = itemById.get(String(value)); const mapped = item && targetFor(item).itemId; if (!mapped) fail('NOT_FOUND'); data[fk.from] = mapped; }
        else fail('NOT_FOUND');
      }
      const keys = Object.keys(data);
      db.$client.prepare(`INSERT INTO "${table.name}" (${keys.map(k => `"${k.replaceAll('"', '""')}"`).join(',')}) VALUES (${keys.map(() => '?').join(',')})`).run(...keys.map(k => data[k]));
    }
  }
  return { warnings, ...(wishlistDropped ? { wishlistDropped } : {}) };
}
