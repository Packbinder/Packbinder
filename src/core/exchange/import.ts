import { and, eq, inArray, or } from 'drizzle-orm';
import { ulid } from 'ulidx';
import type { UserContext } from '../auth/types';
import type { Db } from '../db/client';
import { catalogAlias, catalogItem, catalogSet, catalogSourceKey } from '../db/schema/catalog';
import type { collectionEntry, collectionFolder, importPending, ownProduct } from '../db/schema/collection';
import { numberKey, resolveCatalogIdSync } from '../catalog/ids';
import { collectionTransaction } from '../collection/commands';
import { distributeSync, type Distribution } from '../collection/distribution';
import { fail, gameManifest, validCategory, validDate, validName, validateEntry, validateOpeningTree, validateTraits } from '../collection/rules';
import { knownCurrencies } from '../pricing/currency';
import type { CatalogKeyMatch, CatalogSetCard, ImportPlan } from './import-plan';
import { importCounts, importManifest, legacyDeviations, manifestDeviations, type CatalogAliasRow, type ImportCounts } from './import-manifest';
import { accountRestoreState, exchangeData, removeImportedContent, saveImportManifest, unexportedContents, writeRestored } from './repo/data';

// Konto-Import (Spec Umzug §2.1, Plan U3) über den Schreibweg des Wiederherstellens: eine BEGIN-IMMEDIATE-Transaktion, Marker am Konto.
/** Entscheid Orchestrator: eigene Themes, Tagesstände und Wünsche blockieren den Import nicht und bleiben erhalten; alles andere blockiert. */
const KEPT = ['collection_snapshot', 'user_theme', 'wishlist_item'];
export type ImportTarget = { marker: 'none' | 'same' | 'other'; blocking: string[]; kept: string[] };
/** Verteilte Öffnungen (alle Ebenen): Anzahl, davon mit unbekanntem Einstand bzw. mit Preisen von Hand über dem Einstand. */
export type ImportOpenings = { count: number; unknownCost: number; manualExceeds: number };
/**
 * Ersetzen (Plan Öffnen B2): `deviations` zählt je Art die Abweichungen, `otherTables` die übrigen Nutzertabellen mit Zeilen (etwa
 * Addon-Daten oder später hochgeladene Fotos); jede Abweichung bricht ab. `removed` sind die entfernten Zeilen, `found` beim einmaligen Weg die gezählten.
 */
export type ReplaceReport = { mode: 'manifest' | 'legacy'; reason?: 'no-import' | 'no-manifest' | 'has-manifest'; deviations?: Record<string, number>;
  found?: ImportCounts; removed?: ImportCounts };
export type ImportResult = { status: 'imported' | 'replaced' | 'dry-run' | 'already-imported' | 'not-empty' | 'changed' | 'not-replaceable'; target: ImportTarget;
  openings?: ImportOpenings; replace?: ReplaceReport };
/** `replace`: ersetzt einen früheren Import, nur wenn das Konto genau dem Manifest entspricht; `legacy` ist der einmalige Weg ohne Manifest. */
export type ImportOptions = { marker: string; dryRun?: boolean; replace?: { legacy?: ImportCounts } };
/**
 * Zeilen, die ein Import anlegt und ein Ersetzen entfernt; alle anderen Inhalte außer `KEPT` blockieren auch das Ersetzen. Die Liste
 * „Zu klären“ steht im Manifest; der einmalige Weg ohne Manifest kennt sie nicht und zählt sie als weitere Nutzerdaten.
 */
const REPLACED = { manifest: ['collection_entry', 'collection_folder', 'own_product', 'import_pending'], legacy: ['collection_entry', 'collection_folder', 'own_product'] };
const PENDING_REASON = /^[a-z][a-z-]{0,39}$/;
class DryRun extends Error { constructor(readonly result: ImportResult) { super('dry-run'); } }

/** Katalog-Aliase, deren Quelle oder Ziel eines der Objekte ist (einmaliger Weg des Ersetzens, Instanzdaten). */
function aliasesFor(db: Db, itemIds: string[]): CatalogAliasRow[] {
  const ids = [...new Set(itemIds)]; const out: CatalogAliasRow[] = [];
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    out.push(...db.select({ oldId: catalogAlias.oldId, newId: catalogAlias.newId, createdAt: catalogAlias.createdAt }).from(catalogAlias)
      .where(or(inArray(catalogAlias.oldId, chunk), inArray(catalogAlias.newId, chunk))).all());
  }
  return out;
}

const setOf = (db: Db, setId: string | null) => (setId ? resolveCatalogIdSync(db, setId, 'set') ?? setId : null);
/** Aktive Katalog-Objekte eines Spiels und einer Art mit diesem Quellschlüssel, Aliase aufgelöst, je Treffer mit Set-ID (für Importer-Module). */
export function catalogItemsByKey(db: Db, query: { gameId: string; kind: 'card' | 'sealed'; source: string; externalId: string }): CatalogKeyMatch[] {
  const ids = new Set(db.select({ itemId: catalogSourceKey.itemId }).from(catalogSourceKey)
    .where(and(eq(catalogSourceKey.source, query.source), eq(catalogSourceKey.externalId, query.externalId))).all()
    .map(row => resolveCatalogIdSync(db, row.itemId) ?? row.itemId));
  return [...ids].flatMap(id => {
    const item = db.select().from(catalogItem).where(eq(catalogItem.id, id)).get();
    return item && item.gameId === query.gameId && item.kind === query.kind && item.status === 'active'
      ? [{ id: item.id, number: item.number, variants: item.variants, languages: item.languages, setId: setOf(db, item.setId) }] : [];
  });
}
/** Set-Codes eines Spiels ohne Groß-/Kleinschreibung → Set-IDs (Spec CSV §1, Zuordnung über Set und Nummer), einmal je Lauf und Spiel. */
export function catalogSetCodes(db: Db, gameId: string): Map<string, string[]> {
  const codes = new Map<string, string[]>();
  for (const set of db.select({ id: catalogSet.id, code: catalogSet.code }).from(catalogSet).where(eq(catalogSet.gameId, gameId)).all()) {
    const key = set.code.toLowerCase(); codes.set(key, [...(codes.get(key) ?? []), set.id]);
  }
  return codes;
}
/** Aktive Karten dieser Nummer in den Sets; die Nummer vergleicht wie die Identität im Katalog. Kein Namensabgleich. */
export function catalogCardsByNumber(db: Db, query: { gameId: string; setIds: string[]; number: string }): { id: string }[] {
  return db.select({ id: catalogItem.id }).from(catalogItem).where(and(eq(catalogItem.gameId, query.gameId), eq(catalogItem.kind, 'card'), eq(catalogItem.status, 'active'),
    inArray(catalogItem.setId, query.setIds), eq(catalogItem.numberKey, numberKey(query.number)))).all();
}
/**
 * Aktive Karten eines Spiels in einem Set, Set-Alias aufgelöst (Nachtrag Abgleich §1, Zuordnung über Set und Nummer). Die Nummer
 * vergleicht das Importer-Modul selbst; kein Namensabgleich.
 */
export function catalogCardsInSet(db: Db, query: { gameId: string; setId: string }): CatalogSetCard[] {
  const setId = resolveCatalogIdSync(db, query.setId, 'set'); if (!setId) return [];
  return db.select().from(catalogItem).where(and(eq(catalogItem.gameId, query.gameId), eq(catalogItem.kind, 'card'), eq(catalogItem.setId, setId), eq(catalogItem.status, 'active')))
    .all().map(item => ({ id: item.id, number: item.number, variants: item.variants, languages: item.languages, setId }));
}

/**
 * Schreibt einen Plan in das Konto aus `ctx`. Ein vorhandener Marker blockiert nur, wenn er gleich ist (dann ändert sich nichts);
 * Inhalt außer eigenen Themes und Tagesständen blockiert. Importierte eigene Produkte sind zurückgehalten (keine Prüfliste, keine
 * Beförderung). Ein ungültiger Eintrag bricht alles ab; der Probelauf schreibt alles in der Transaktion und rollt sie zurück.
 * Öffnungen (Spec Öffnen §4): Herkunft nur innerhalb des Plans, geprüft wie beim Wiederherstellen (Sealed, `opened`, kein Zyklus);
 * danach verteilt jede oberste Öffnung ihren Einstand rekursiv (`distributeSync`, ohne Stundengrenze wie der ganze Import).
 */
export async function importPlan(ctx: UserContext, plan: ImportPlan, opts: ImportOptions): Promise<ImportResult> {
  try {
    return collectionTransaction(ctx, scoped => {
      const db = scoped.db!; const state = accountRestoreState(scoped); const marker = state.marker; const contents = state.contents;
      const target: ImportTarget = { marker: marker === null ? 'none' : marker === opts.marker ? 'same' : 'other',
        blocking: contents.filter(t => !KEPT.includes(t)), kept: contents.filter(t => KEPT.includes(t)) };
      let replace: ReplaceReport | undefined;
      if (opts.replace) {
        // Prüfung, Löschen und Neuimport in dieser einen Transaktion; ein Fehler danach rollt auch das Löschen zurück.
        const mode = opts.replace.legacy ? 'legacy' : 'manifest';
        if (marker === null) return { status: 'not-replaceable', target, replace: { mode, reason: 'no-import' } };
        if (mode === 'manifest' && !state.manifest) return { status: 'not-replaceable', target, replace: { mode, reason: 'no-manifest' } };
        if (mode === 'legacy' && state.manifest) return { status: 'not-replaceable', target, replace: { mode, reason: 'has-manifest' } };
        const current = exchangeData(scoped);
        // Auch nicht exportierte Nutzerdaten, die mit den Posten wegfielen (Fotos), blockieren (Codeprüfung 02.11.2026).
        const otherTables = target.blocking.filter(t => !REPLACED[mode].includes(t)).length + unexportedContents(scoped).length;
        const deviations = { ...(state.manifest ? manifestDeviations(state.manifest, current) : legacyDeviations(current, opts.replace.legacy!, aliasesFor(db, current.entries.flatMap(e => (e.itemId ? [e.itemId] : []))))), otherTables };
        replace = { mode, deviations, ...(mode === 'legacy' && { found: importCounts(current) }) };
        if (Object.values(deviations).some(n => n > 0)) return { status: 'changed', target, replace };
        removeImportedContent(scoped); replace.removed = importCounts(current);
      } else {
        if (target.marker === 'same') return { status: 'already-imported', target };
        if (target.blocking.length) return { status: 'not-empty', target };
      }
      const now = new Date().toISOString();
      const folderIds = new Map<string, string>();
      const folders: (typeof collectionFolder.$inferInsert)[] = plan.folders.map(f => {
        const id = ulid(); if (folderIds.has(f.ref)) fail('INVALID_EXPORT'); folderIds.set(f.ref, id);
        const name = validName(f.name, 60); return { id, userId: scoped.userId, name, nameKey: name.toLowerCase(), createdAt: now };
      });
      if (new Set(folders.map(f => f.nameKey)).size !== folders.length) fail('FOLDER_EXISTS');
      const products = new Map<string, typeof ownProduct.$inferInsert>();
      for (const p of plan.ownProducts) {
        const manifest = gameManifest(p.gameId);
        if (products.has(p.ref)) fail('INVALID_EXPORT');
        if (p.kind === 'sealed') validCategory(p.category);
        if (!p.languages.length || p.languages.some(l => !manifest.languages.includes(l))) fail('INVALID_LANGUAGE');
        if (p.kind === 'sealed' ? p.variants.length : !p.variants.length || p.variants.some(v => !manifest.variants.some(a => a.id === v))) fail('INVALID_VARIANT');
        products.set(p.ref, { id: `u_${ulid()}`, userId: scoped.userId, gameId: p.gameId, kind: p.kind, name: validName(p.name, 120),
          category: p.kind === 'sealed' ? p.category : null, languages: p.languages, variants: p.variants, setId: null, number: null, rarity: null,
          editionNote: null, releaseDate: null, sourceRef: null, restoredItem: null, state: 'private', promotedItemId: null, createdAt: now, reviewHeldAt: now });
      }
      const entryIds = new Map<string, string>();
      const ids = plan.entries.map(e => {
        const id = ulid(); if (e.ref === undefined) return id;
        if (entryIds.has(e.ref)) fail('INVALID_EXPORT'); entryIds.set(e.ref, id); return id;
      });
      const kinds = new Map<string, 'card' | 'sealed'>();
      const entries: (typeof collectionEntry.$inferInsert)[] = plan.entries.map((e, index) => {
        const own = e.ownProductRef !== null ? products.get(e.ownProductRef) : undefined;
        if (e.ownProductRef !== null && !own) fail('NOT_FOUND');
        const input = { itemId: e.itemId ?? undefined, ownProductId: own?.id, quantity: e.quantity, language: e.language, variant: e.variant,
          condition: e.condition, purchaseMinor: e.purchaseMinor, purchaseCurrency: e.purchaseCurrency, purchaseDate: e.purchaseDate, note: e.note };
        validateEntry(input);
        if (!knownCurrencies().includes(e.purchaseCurrency)) fail('INVALID_CURRENCY');
        let itemId: string | null = null;
        if (e.itemId !== null) {
          itemId = resolveCatalogIdSync(db, e.itemId);
          const item = itemId ? db.select().from(catalogItem).where(eq(catalogItem.id, itemId)).get() : undefined;
          if (!item || item.status !== 'active') fail('NOT_FOUND');
          validateTraits(input, item); kinds.set(ids[index], item.kind);
        } else { validateTraits(input, { kind: own!.kind, gameId: own!.gameId, languages: own!.languages, variants: own!.variants ?? [] }); kinds.set(ids[index], own!.kind); }
        const folderId = e.folderRef !== null ? folderIds.get(e.folderRef) : null; if (folderId === undefined) fail('NOT_FOUND');
        const status = e.status ?? 'active'; if (!['active', 'opened', 'sold'].includes(status)) fail('INVALID_EXPORT');
        validDate(e.statusAt);
        const openedFromEntryId = e.openedFromRef != null ? entryIds.get(e.openedFromRef) : null; if (openedFromEntryId === undefined) fail('INVALID_EXPORT');
        return { id: ids[index], userId: scoped.userId, itemId, ownProductId: own?.id ?? null, viaOwnProductId: null, quantity: e.quantity, language: e.language,
          variant: e.variant, condition: e.condition, purchaseMinor: e.purchaseMinor, purchaseCurrency: e.purchaseCurrency, purchaseDate: e.purchaseDate,
          folderId, note: e.note, createdAt: now, updatedAt: now, status, statusAt: e.statusAt ?? null, openedFromEntryId, purchaseManual: false };
      });
      validateOpeningTree(entries.map(e => ({ id: e.id, status: e.status!, kind: kinds.get(e.id)!, openedFromEntryId: e.openedFromEntryId ?? null })));
      // Eltern vor ihrem Inhalt schreiben, damit jeder Verweis beim Einfügen schon gilt (Baum ist oben geprüft, endet also).
      const parents = new Map(entries.map(e => [e.id, e.openedFromEntryId ?? null]));
      const depth = (id: string): number => { let n = 0; for (let p = parents.get(id); p; p = parents.get(p)) n++; return n; };
      const depths = new Map(entries.map(e => [e.id, depth(e.id)]));
      entries.sort((x, y) => depths.get(x.id)! - depths.get(y.id)!);
      // Liste „Zu klären“ (Nachtrag Abgleich §2): Herkunft nur auf eine geöffnete Plan-Zeile, ein unbekanntes Objekt wird nicht gemerkt.
      const pending: (typeof importPending.$inferInsert)[] = (plan.pending ?? []).map(p => {
        if (!PENDING_REASON.test(p.reason) || !['card', 'sealed'].includes(p.kind) || !Number.isInteger(p.quantity) || p.quantity < 0) fail('INVALID_EXPORT');
        if (p.gameId !== null) gameManifest(p.gameId);
        const status = p.status ?? 'active'; if (!['active', 'opened', 'sold'].includes(status)) fail('INVALID_EXPORT');
        if (p.purchaseMinor !== null && (!Number.isInteger(p.purchaseMinor) || p.purchaseMinor < 0 || p.purchaseMinor > 10_000_000)) fail('INVALID_PRICE');
        if (!knownCurrencies().includes(p.purchaseCurrency)) fail('INVALID_CURRENCY');
        validDate(p.purchaseDate); validDate(p.statusAt);
        if (p.note.length > 500) fail('INVALID_NOTE');
        const folderId = p.folderRef !== null ? folderIds.get(p.folderRef) : null; if (folderId === undefined) fail('NOT_FOUND');
        const parent = p.openedFromRef != null ? entries.find(e => e.id === entryIds.get(p.openedFromRef!)) : null;
        if (parent === undefined || parent && parent.status !== 'opened') fail('INVALID_EXPORT');
        const itemId = p.itemId ? resolveCatalogIdSync(db, p.itemId) : null;
        const short = (v: string | null, max: number) => (v === null ? null : v.slice(0, max));
        return { id: ulid(), userId: scoped.userId, reason: p.reason, kind: p.kind, gameId: p.gameId, name: validName(p.name.slice(0, 200), 200),
          setName: short(p.setName, 200), number: short(p.number, 50), category: short(p.category, 60), variant: short(p.variant, 60),
          language: short(p.language, 20), condition: short(p.condition, 20), quantity: p.quantity, purchaseMinor: p.purchaseMinor,
          purchaseCurrency: p.purchaseCurrency, purchaseDate: p.purchaseDate, folderId, note: p.note, status, statusAt: p.statusAt ?? null,
          openedFromEntryId: parent?.id ?? null, itemId, createdAt: now };
      });
      writeRestored(scoped, { folders, ownProducts: [...products.values()], entries, snapshots: [], pending, exportId: opts.marker });
      const openings: ImportOpenings = { count: 0, unknownCost: 0, manualExceeds: 0 };
      const count = (d: Distribution) => { openings.count++; if (d.costMinor === null) openings.unknownCost++; if (d.manualExceeds) openings.manualExceeds++; d.nested.forEach(count); };
      // Erste Verteilung: auch verkaufter Inhalt bekommt seinen Anteil, danach bleibt er eingefroren (Spec Verkaufen §1).
      for (const e of entries) if (e.status === 'opened' && !e.openedFromEntryId) count(distributeSync(scoped, e.id, { initial: true }));
      // Manifest erst nach der Verteilung: es hält den Stand fest, den ein späteres Ersetzen unverändert vorfinden muss.
      saveImportManifest(scoped, importManifest(exchangeData(scoped)));
      if (opts.dryRun) throw new DryRun({ status: 'dry-run', target, openings, ...(replace && { replace }) });
      return { status: replace ? 'replaced' : 'imported', target, openings, ...(replace && { replace }) };
    });
  } catch (error) {
    if (error instanceof DryRun) return error.result;
    throw error;
  }
}
