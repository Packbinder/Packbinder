import type { PackageAlias } from './package-alias';
import { applyCatalogAlias } from '../userdata/instance/catalog-alias';
import { mergeOwnProductsByKey } from '../userdata/instance/collection';
import { join } from 'node:path';
import { access, readdir } from 'node:fs/promises';
import { setTimeout } from 'node:timers/promises';
import { and, eq, ne, isNull } from 'drizzle-orm';
import type { Db } from '../db/client';
import { runInTransaction } from '../db/tx';
import { createPackageStatements, withBuilderReferenceIndexes } from '../db/package-statements';
type PackageStatements = ReturnType<typeof createPackageStatements>;
import { catalogPackageKey, catalogPackageRevocation, catalogPackageState, catalogPackageConflict } from '../db/schema/catalog';
import { gameModules } from '../modules/games';
import { sourceModules } from '../modules/sources';
import { canonicalHash, itemSearchText, normalizeSearch } from './records';
import { isLocalId, numberKey } from './ids';
import { applyCorrections, correctedItemIds } from './corrections';
import type { Config } from '../config';
import { compareVersion, packageEntrySchema, revocationSchema, versionSchema, type PackageEntry, type Revocation } from './package-format';
import { assertPayloadPresent, keyToken, packageError, readJsonl, readSignedManifest, verifyPackage } from './package-verify';
import { assertCatalogPaths, removeCatalogDir } from './package-paths';
export type Mapping = { keyspace: 'set' | 'item'; source: string; externalId: string; packageId: string; status: 'active' | 'former' };
function conflict(s: PackageStatements, gameId: string, version: string, entry: PackageEntry, reason: string) {
  const now = new Date().toISOString(); const id = canonicalHash({ gameId, id: entry.id, reason });
  s.conflict.insert({ id, gameId, packageId: entry.id, reason, detail: { keys: entry.keys }, version, firstSeen: now, lastSeen: now, resolvedAt: null }, { target: ['id'], update: ['lastSeen', 'version', 'resolvedAt'] });
}
function applyEntry(s: PackageStatements, gameId: string, version: string, e: PackageEntry, pendingAliasIds: ReadonlySet<string> = new Set()) {
  const set = e.kind === 'set'; const table = set ? s.set : s.item; const kt = set ? s.setKey : s.itemKey;
  const known = table.get('id=?', e.id);
  const matches = e.keys.flatMap<{ source: string; externalId: string; itemId?: string; setId?: string }>(k => kt.all('source=? AND external_id=?', k.source, k.externalId)).map(k => ({ ...k, id: ('setId' in k ? k.setId : k.itemId)! }));
  const owners = new Set(matches.map(k => k.id));
  const ownerRows = owners.size ? [...owners].flatMap(id => { const row = table.get('id=?', id); return row ? [row] : []; }).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0) : [];
  const code = e.fields.code?.value as string | undefined;
  const print = e.kind === 'card' && e.setId && e.numberKey ? s.item.all("game_id=? AND kind='card' AND id NOT IN (SELECT old_id FROM catalog_alias) AND set_id=? AND number_key=?", gameId, e.setId, e.numberKey).find(item => !pendingAliasIds.has(item.id)) : undefined;
  // Wirksame Identität (Spec Katalog korrigieren §4): Eine Karte, deren Nummernkorrektur die Paketnummer als Quellbasis hat, gilt als dieselbe.
  const corrected = e.kind === 'card' && e.setId && e.numberKey ? s.correction.all("field='number' AND EXISTS (SELECT 1 FROM catalog_item i WHERE i.id=item_id AND i.game_id=? AND i.kind='card' AND i.set_id=?) AND NOT EXISTS (SELECT 1 FROM catalog_alias a WHERE a.old_id=item_id)", gameId, e.setId)
    .filter(c => c.sourceValue !== null && numberKey(c.sourceValue) === e.numberKey && !pendingAliasIds.has(c.itemId)).map(c => c.itemId) : [];
  const localId = known?.id ?? ownerRows[0]?.id;
  const identity = set && code ? s.set.get('game_id=? AND code=?', gameId, code)
    : localId && corrected.includes(localId) ? { id: localId } : print ?? (corrected.length ? { id: corrected[0] } : undefined);
  const localKeys = localId ? kt.all(set ? 'set_id=?' : 'item_id=?', localId).map(k => ({ ...k, id: ('setId' in k ? k.setId : k.itemId)! })) : [];
  const keys = [...matches, ...localKeys];
  const revoked = e.keys.flatMap(k => s.revocation.all('game_id=? AND keyspace=? AND source=? AND external_id=?', gameId, set ? 'set' : 'item', k.source, k.externalId));
  if (revoked.some(r => keys.some(k => k.source === r.source && k.externalId === r.externalId && k.id === r.wrongId) && e.keys.some(k => k.source === r.source && k.externalId === r.externalId))) return conflict(s, gameId, version, e, 'widerrufene Zuordnung');
  if ((set ? s.item : s.set).get('id=?', e.id) || (set ? s.setAlias : s.alias).get('old_id=?', e.id)) return conflict(s, gameId, version, e, 'ID belegt');
  let local = known ?? (owners.size === 1 ? ownerRows[0] : undefined);
  const fail = (reason: string) => conflict(s, gameId, version, e, reason);
  if (owners.size > 1 || (known && [...owners].some(id => id !== known.id))) return fail('Schlüssel belegt');
  if (local && (local.gameId !== gameId || ('kind' in local && local.kind !== e.kind))) return fail('Spiel oder Art widerspricht');
  if (!known && local && !isLocalId(local.id)) return fail('Paket-ID belegt');
  if (identity && identity.id !== local?.id) return fail('Identitätskollision');
  if (local && e.keys.some(k => sourceModules().find(s => s.id === k.source)?.keys === 'one' && keys.some(old => old.id === local!.id && old.source === k.source && !e.keys.some(next => next.source === old.source && next.externalId === old.externalId)))) return fail('Quell-Schlüssel widerspricht');
  if (e.setId) {
    const parent = s.set.get('id=?', e.setId);
    if (!parent || parent.gameId !== gameId) { if (!e.keyOnly) fail('zurückgestellt'); return; }
    if (local && 'setId' in local && local.setId && local.setId !== e.setId) return fail('Set widerspricht');
  }
  if (!known && local) {
    const oldId = local.id; table.update({ id: e.id }, oldId);
    const aliases = set ? s.setAlias : s.alias;
    aliases.insert({ oldId, newId: e.id, reason: 'Paket-Schlüssel', createdAt: new Date().toISOString() }, 'ignore');
    local = { ...local, id: e.id };
  }
  if (!local && e.keyOnly) return;
  const now = new Date().toISOString(); const values = Object.fromEntries(Object.entries(e.fields).filter(([, v]) => v).map(([k, v]) => [k, v!.value]));
  const origins = Object.fromEntries(Object.entries(e.fields).filter(([, v]) => v).map(([k, v]) => [k, v!.origin]));
  if (!local) {
    if (set) {
      s.set.insert({ id: e.id, gameId, code: code!, slug: `${gameId}/${code}`, nameEn: values.nameEn as string, fieldOrigin: origins, createdAt: now, updatedAt: now, ...values });
      s.setImport.insert({ setId: e.id, status: 'partial' });
    } else {
      const setCode = e.setId ? s.set.get('id=?', e.setId)!.code : 'products';
      const slugPart = e.kind === 'card' ? e.numberKey : normalizeSearch(values.nameEn as string).replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'product';
      s.item.insert({ id: e.id, gameId, kind: e.kind as 'card' | 'sealed', setId: e.setId, numberKey: e.numberKey, category: e.category, variants: e.variants, slug: `${gameId}/${setCode}/${slugPart}`, nameEn: values.nameEn as string, nameSearch: itemSearchText(values.nameEn as string, values.nameDe as string | undefined), fieldOrigin: { ...origins, setKey: 'packbinder', category: 'packbinder', priceKeys: 'packbinder' }, createdAt: now, updatedAt: now, ...values });
    }
  } else {
    const ownValues = set ? values : { ...values, ...(e.setId ? { setId: e.setId } : {}), ...(e.category ? { category: e.category } : {}) };
    const fill = Object.fromEntries(Object.entries(ownValues).filter(([k]) => { const v = (local as unknown as Record<string, unknown>)[k]; return v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length); }));
    if (!set && ('nameEn' in fill || 'nameDe' in fill)) fill.nameSearch = normalizeSearch(`${fill.nameEn ?? local.nameEn} ${fill.nameDe ?? ('nameDe' in local ? local.nameDe ?? '' : '')}`);
    if (Object.keys(fill).length) table.update({ ...fill, fieldOrigin: { ...origins, ...local.fieldOrigin }, updatedAt: now }, e.id);
  }
  for (const key of e.keys.filter(k => k.status === 'active')) {
    if (set) s.setKey.insert({ setId: e.id, source: key.source, externalId: key.externalId }, 'ignore');
    else s.itemKey.insert({ itemId: e.id, source: key.source, externalId: key.externalId }, 'ignore');
  }
  if (!set) for (const p of e.priceKeys) s.priceKey.insert({ itemId: e.id, ...p }, 'ignore');
}
type MappingBatch = { gameId: string; version: string; keys?: Mapping[]; revocations: Revocation[]; entries: PackageEntry[]; deferItemIds?: ReadonlySet<string> };
type BuilderMappingBatch = Omit<MappingBatch, 'keys' | 'entries'> & { keys: Iterable<Mapping>; entries: Iterable<PackageEntry> };
function writeMappings(s: PackageStatements, opts: MappingBatch | BuilderMappingBatch) {
  for (const r of opts.revocations) s.revocation.insert({ ...r, gameId: opts.gameId, version: opts.version }, { target: ['keyspace', 'source', 'externalId', 'wrongId'], update: ['version'] });
  const mappings = opts.keys ?? (function* () {
    for (const e of opts.entries) for (const k of e.keys) yield { keyspace: e.kind === 'set' ? 'set' as const : 'item' as const, source: k.source, externalId: k.externalId, packageId: e.id, status: k.status };
  })();
  for (const m of mappings) s.mapping.insert({ ...m, gameId: opts.gameId, version: opts.version }, { target: ['keyspace', 'source', 'externalId'], update: ['packageId', 'status', 'gameId', 'version'] });
  for (const e of opts.entries) if (!opts.deferItemIds?.has(e.id)) applyEntry(s, opts.gameId, opts.version, e);
}
export function applyPackageMappings(db: Db, opts: MappingBatch): void {
  if (opts.entries.length > 100 || (opts.keys?.length ?? 0) > 100 || opts.revocations.length > 100) throw new Error('Paket-Stapel größer als 100');
  const statements = createPackageStatements(db);
  runInTransaction(db, () => {
    writeMappings(statements, opts);
    // Korrekturen der Objekte dieses Stapels in derselben Transaktion (Spec Katalog korrigieren §4): ein Abbruch lässt keinen Stapel unkorrigiert.
    for (const id of correctedItemIds(db, opts.entries.filter(e => e.kind !== 'set' && !opts.deferItemIds?.has(e.id)).map(e => e.id))) applyCorrections(db, id);
  });
}
// Exclusive catalog builder only: no account writers share this database.
export function replaceBuilderRegister(db: Db, opts: BuilderMappingBatch): void {
  const statements = createPackageStatements(db);
  runInTransaction(db, () => withBuilderReferenceIndexes(db, () => {
    statements.mapping.deleteGame(opts.gameId); statements.revocation.deleteGame(opts.gameId);
    writeMappings(statements, opts);
  }));
}
// Target materialization belongs to the alias transaction: a full target may carry
// keys still owned by oldId, and may have exactly the same print identity.
export function applyPackageAlias(db: Db, gameId: string, version: string, alias: PackageAlias, entry?: PackageEntry, oldIds: ReadonlySet<string> = new Set([alias.oldId])): boolean {
  let failure: typeof catalogPackageConflict.$inferSelect | undefined;
  try {
    return runInTransaction(db, tx => {
      const s = createPackageStatements(tx);
      if (s.alias.get('old_id=?', alias.oldId)?.newId === alias.newId) { if (entry) applyEntry(s, gameId, version, entry); return true; }
      const old = s.item.get('id=?', alias.oldId); const next = s.item.get('id=?', alias.newId);
      if (!next && old) {
        s.item.update({ status: 'retired' }, old.id);
        if (!entry || entry.keyOnly) s.item.insert({ ...old, id: alias.newId, status: 'active' });
      }
      if (entry) {
        const keys = entry.keys.filter(k => !oldIds.has(s.itemKey.get('source=? AND external_id=?', k.source, k.externalId)?.itemId ?? ''));
        applyEntry(s, gameId, version, { ...entry, keys }, oldIds);
      }
      if (applyCatalogAlias(tx, gameId, version, alias)) return true;
      failure = tx.select().from(catalogPackageConflict).where(and(eq(catalogPackageConflict.gameId, gameId), eq(catalogPackageConflict.packageId, alias.oldId), eq(catalogPackageConflict.version, version), isNull(catalogPackageConflict.resolvedAt))).all().find(c => c.reason.startsWith('alias-') && (c.detail as PackageAlias).newId === alias.newId);
      throw new Error('Alias-Konflikt');
    });
  } catch (error) {
    if (!failure) throw error;
    const row = failure;
    runInTransaction(db, tx => tx.insert(catalogPackageConflict).values(row).onConflictDoUpdate({ target: catalogPackageConflict.id, set: { lastSeen: row.lastSeen, version, resolvedAt: null } }).run());
    return false;
  }
}
// Fehler beim Lesen und Prüfen des Pakets tragen `damaged`: Dann darf der Lauf auf das nächste gültige Paket zurückfallen.
function damaged(signal: AbortSignal) { return (error: unknown): never => { signal.throwIfAborted(); throw Object.assign(error as Error, { damaged: true }); }; }
/** Nie ein Paket unter der Untergrenze der Instanz (`packageFloor`), auch nicht für ein Spiel ohne Paketstand. */
function assertFloor(db: Db, version: string) { const floor = packageFloor(db); if (floor && compareVersion(version, floor) < 0) packageError('PACKAGE_OLDER', `Paket ${version} älter als eingelesen ${floor}`); }
export async function importPackage(db: Db, dir: string, opts: { games: string[]; keysDir: string; signal: AbortSignal; afterBatch?: () => void }) {
  opts.signal.throwIfAborted();
  try { await access(join(dir, 'manifest.json')); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    const entries = await readdir(dir).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return []; throw error; });
    if (entries.some(name => name !== '.gitkeep')) throw Object.assign(new Error('Paket enthält Dateien, aber kein manifest.json'), { code: 'PACKAGE_INVALID', damaged: true });
    opts.signal.throwIfAborted();
    return { skipped: 'no-package' as const };
  }
  if (opts.games.length) {
    const manifest = await readSignedManifest(dir, opts.keysDir, opts.signal).catch(damaged(opts.signal));
    assertFloor(db, manifest.version);
    const requested = opts.games.filter(game => manifest.games[game]);
    if (!requested.length) return { skipped: 'no-matching-games' as const };
    const states = requested.map(game => db.select().from(catalogPackageState).where(eq(catalogPackageState.gameId, game)).get());
    for (const state of states) if (state && compareVersion(manifest.version, state.version) < 0) packageError('PACKAGE_OLDER');
    if (states.every(state => state?.version === manifest.version && state.status === 'complete')) return { skipped: 'already-complete' as const };
  }
  const checked = await verifyPackage(dir, opts.keysDir, opts.signal, opts.games.length ? opts.games : undefined).catch(damaged(opts.signal));
  try {
    const { manifest } = checked; const games = opts.games.filter(g => manifest.games[g]);
    // Ohne Spiele nur Prüfung, kein Import: keine Untergrenze (Rauchtest k auf frischem Datenordner).
    if (games.length) assertFloor(db, manifest.version);
    for (const game of games) {
      const state = db.select().from(catalogPackageState).where(eq(catalogPackageState.gameId, game)).get();
      if (state && compareVersion(manifest.version, state.version) < 0) packageError('PACKAGE_OLDER');
    }
    const results: string[] = [];
    for (const gameId of games) {
      opts.signal.throwIfAborted();
      const state = db.select().from(catalogPackageState).where(eq(catalogPackageState.gameId, gameId)).get();
      if (state?.version === manifest.version && state.status === 'complete') continue;
      db.insert(catalogPackageState).values({ gameId, version: manifest.version, format: 'catalog/v1', status: 'importing', startedAt: new Date().toISOString() }).onConflictDoUpdate({ target: catalogPackageState.gameId, set: { version: manifest.version, status: 'importing', finishedAt: null } }).run();
      // Revocations first: line order cannot resurrect the wrong pair.
      let revs: Revocation[] = [];
      for await (const r of readJsonl(join(checked.dir, 'revocations.jsonl.gz'), revocationSchema)) {
        if (checked.ids.get(r.wrongId)?.game !== gameId) continue; revs.push(r);
        if (revs.length === 100) { opts.signal.throwIfAborted(); applyPackageMappings(db, { gameId, version: manifest.version, entries: [], revocations: revs }); revs = []; }
      }
      if (revs.length) applyPackageMappings(db, { gameId, version: manifest.version, entries: [], revocations: revs });
      const aliases = checked.aliases.filter(a => checked.ids.get(a.oldId)?.game === gameId);
      const targetIds = new Set(aliases.map(a => a.newId)); const targets = new Map<string, PackageEntry>();
      let entries: PackageEntry[] = [];
      async function flush() {
        opts.signal.throwIfAborted(); applyPackageMappings(db, { gameId, version: manifest.version, entries, revocations: [], deferItemIds: targetIds }); entries = [];
        opts.afterBatch?.(); await setTimeout(0); opts.signal.throwIfAborted();
      }
      for await (const e of readJsonl(join(checked.dir, manifest.games[gameId].file), packageEntrySchema)) { if (targetIds.has(e.id)) targets.set(e.id, e); entries.push(e); if (entries.length === 100) await flush(); }
      if (entries.length) await flush();
      for (const alias of aliases) {
        opts.signal.throwIfAborted(); applyPackageAlias(db, gameId, manifest.version, alias, targets.get(alias.newId), new Set(aliases.filter(a => a.newId === alias.newId).map(a => a.oldId)));
        opts.afterBatch?.(); await setTimeout(0);
      }
      opts.signal.throwIfAborted();
      runInTransaction(db, tx => {
        tx.delete(catalogPackageKey).where(and(eq(catalogPackageKey.gameId, gameId), ne(catalogPackageKey.version, manifest.version))).run();
        tx.delete(catalogPackageRevocation).where(and(eq(catalogPackageRevocation.gameId, gameId), ne(catalogPackageRevocation.version, manifest.version))).run();
        tx.update(catalogPackageConflict).set({ resolvedAt: new Date().toISOString() }).where(and(eq(catalogPackageConflict.gameId, gameId), ne(catalogPackageConflict.version, manifest.version), isNull(catalogPackageConflict.resolvedAt))).run();
        mergeOwnProductsByKey(tx, gameId);
        tx.update(catalogPackageState).set({ status: 'complete', finishedAt: new Date().toISOString() }).where(eq(catalogPackageState.gameId, gameId)).run();
      }); results.push(gameId);
    }
    return { version: checked.manifest.version, games: results };
  } finally { await checked.cleanup(); }
}
/** Heruntergeladene Pakete liegen je Version unter `DATA_DIR/catalog/packages/<version>/`; das Image-Paket bleibt getrennt. */
export function downloadedPackagesDir(dataDir: string): string { return join(dataDir, 'catalog', 'packages'); }
export type CurrentPackage = { dir: string; version: string; origin: 'image' | 'download' };
/** Untergrenze der Instanz (Plan M6 R1.3): die höchste je eingelesene Paketversion über alle Spiele, `null` vor dem ersten Import. */
export function packageFloor(db: Db): string | null {
  return db.select({ version: catalogPackageState.version }).from(catalogPackageState).all().reduce<string | null>((max, { version }) => !max || compareVersion(version, max) > 0 ? version : max, null);
}
/**
 * Paket-Job im Worker: importiert das gewählte Paket. Scheitert es beim Lesen oder Prüfen, wird ein heruntergeladenes verworfen
 * (der nächste Download holt dieselbe Version neu) und der Lauf fällt auf den nächstbesten Kandidaten ab der Grenze zurück.
 */
export async function importCurrentPackage(db: Db, opts: { imageDir: string; dataDir: string; keysDir: string; games: string[]; signal: AbortSignal }) {
  // Ohne Spiele wird nur geprüft, nichts eingelesen (Rauchtest auf frischem Datenordner): keine Untergrenze nötig.
  const candidates = await packageCandidates({ ...opts, floor: opts.games.length ? packageFloor(db) : null });
  if (!candidates.length) return importPackage(db, opts.imageDir, opts);
  let first: unknown;
  for (const candidate of candidates) {
    try { return await importPackage(db, candidate.dir, opts); }
    catch (error) {
      opts.signal.throwIfAborted(); if (!(error as { damaged?: boolean }).damaged) throw error; first ??= error;
      if (candidate.origin === 'download') { await assertCatalogPaths(opts.dataDir); await removeCatalogDir(candidate.dir, opts.imageDir); }
    }
  }
  throw first;
}
/**
 * Wahl des Pakets (Plan M6 R1.3) für Job, Runtime-Start und Worker: das neueste Paket mit gültig signiertem Manifest und
 * vorhandenen Nutzdateien aus Image-Ordner und Downloads, nie unter `floor` (`packageFloor`). Ein Download zählt nur, wenn sein
 * Ordnername seiner Version entspricht; bei Gleichstand gilt das Image. Ungültige Kandidaten werden übergangen, `null` heißt:
 * kein gültiges Paket.
 */
export async function currentPackageDir(opts: { imageDir: string; dataDir: string; keysDir: string; signal?: AbortSignal; floor?: string | null }): Promise<CurrentPackage | null> {
  return (await packageCandidates(opts))[0] ?? null;
}
/** Alle wählbaren Pakete, das beste zuerst (bei Gleichstand das Image). */
async function packageCandidates(opts: { imageDir: string; dataDir: string; keysDir: string; signal?: AbortSignal; floor?: string | null }): Promise<CurrentPackage[]> {
  const signal = opts.signal ?? new AbortController().signal; const root = downloadedPackagesDir(opts.dataDir);
  const names = await readdir(root).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return [] as string[]; throw error; });
  const candidates: Omit<CurrentPackage, 'version'>[] = [{ dir: opts.imageDir, origin: 'image' }, ...names.filter(n => versionSchema.safeParse(n).success).map(n => ({ dir: join(root, n), origin: 'download' as const }))];
  const valid: CurrentPackage[] = [];
  for (const candidate of candidates) {
    let version: string;
    try { version = (await readSignedManifest(candidate.dir, opts.keysDir, signal)).version; await assertPayloadPresent(candidate.dir); } catch { signal.throwIfAborted(); continue; }
    if (candidate.origin === 'download' && join(root, version) !== candidate.dir) continue;
    if (opts.floor && compareVersion(version, opts.floor) < 0) continue;
    valid.push({ ...candidate, version });
  }
  // Stabil sortiert: das Image steht vorn und gewinnt den Gleichstand.
  return valid.sort((a, b) => compareVersion(b.version, a.version));
}
export async function packageDue(db: Db, config: Pick<Config, 'catalogPackage' | 'catalogPackageDir' | 'catalogPublicKeys' | 'dataDir'>): Promise<boolean> {
  if (!config.catalogPackage) return false;
  const floor = packageFloor(db);
  const dir = (await currentPackageDir({ imageDir: config.catalogPackageDir, dataDir: config.dataDir, keysDir: config.catalogPublicKeys, floor }))?.dir ?? config.catalogPackageDir;
  const { readFile } = await import('node:fs/promises');
  let version: string; let available: Record<string, unknown>; try { const raw = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8')); version = raw.version; compareVersion(version, version); available = raw.games ?? {}; } catch { return false; }
  if (floor && compareVersion(version, floor) < 0) return false;
  const { catalogGame } = await import('../db/schema/catalog');
  return db.select().from(catalogGame).where(eq(catalogGame.enabled, true)).all().some(g => {
    if (!available[g.id] || !gameModules().some(m => m.manifest.id === g.id)) return false;
    const state = db.select().from(catalogPackageState).where(eq(catalogPackageState.gameId, g.id)).get();
    return !state || state.status === 'importing' || compareVersion(version, state.version) > 0;
  });
}
// Used by the register checker without source-specific knowledge.
export { keyToken };
