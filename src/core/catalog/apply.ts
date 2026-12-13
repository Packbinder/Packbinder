import { and, eq, notInArray } from 'drizzle-orm';
import type { Db } from '../db/client';
import { runInTransaction } from '../db/tx';
import { catalogPackageRevocation, catalogAlias, catalogSetAlias, catalogCandidate, catalogGame, catalogItem, catalogPriceKey, catalogSet, catalogSetImport, catalogSetKey, catalogSourceKey } from '../db/schema/catalog';
import type { GameModule } from '../modules/game-module';
import { gameSources } from '../modules/sources';
import { OWN_ORIGIN, itemFieldOrigin } from './fields';
import { cardsWithSourceNumber, correctRecord } from './corrections';
import { newLocalId, numberKey, packageIdsForKeys } from './ids';
import { canonicalHash, catalogRecordSchema, normalizeSearch, type CatalogRecord, type SourceKey } from './records';
export type ApplyResult = {
  sets: { inserted: number; updated: number }; items: { inserted: number; updated: number; unchanged: number };
  candidates: { created: number; alreadyOpen: number; alreadyDecided: number }; skipped: { category: number; noKey: number; excludedSets: number; invalid: number; unavailable: number }; setsCompleted: number;
  unavailableRecords: { source: string; externalId: string; reason: 'network' | 'rate-limit' | 'server' }[];
  ambiguousKeys: (SourceKey & { ownerId: string; itemId: string })[];
  invalidRecords: { source: string; externalId: string; reason: 'not-found' | 'schema' }[];
};
function emptyResult(): ApplyResult { return { sets: { inserted: 0, updated: 0 }, items: { inserted: 0, updated: 0, unchanged: 0 }, candidates: { created: 0, alreadyOpen: 0, alreadyDecided: 0 }, skipped: { category: 0, noKey: 0, excludedSets: 0, invalid: 0, unavailable: 0 }, setsCompleted: 0, invalidRecords: [], unavailableRecords: [], ambiguousKeys: [] }; }
/** Stand der Kartendaten je Set; erhöht, wenn Loader neue Felder liefern (2026-11: Bildverweise, Spec Bilder B1b). */
export const CATALOG_DETAILS_VERSION = 1;
export type ApplyRun = { game: GameModule; now: string; seen: Map<string, string>; counts: ApplyResult; result(): ApplyResult };
export function createApplyRun(game: GameModule, opts: { now: Date }): ApplyRun {
  return { game, now: opts.now.toISOString(), seen: new Map(), counts: emptyResult(), result() { return structuredClone(this.counts); } };
}
export function resolveSet(db: Db, gameId: string, key?: SourceKey): string | null {
  if (!key) return null;
  return db.select({ id: catalogSet.id }).from(catalogSetKey).innerJoin(catalogSet, eq(catalogSet.id, catalogSetKey.setId))
    .where(and(eq(catalogSet.gameId, gameId), eq(catalogSetKey.source, key.source), eq(catalogSetKey.externalId, key.externalId))).get()?.id ?? null;
}
function candidate(db: Db, run: ApplyRun, record: CatalogRecord, reason: string) {
  const recordHash = canonicalHash(record); const gameId = run.game.manifest.id;
  const existing = db.select().from(catalogCandidate).where(and(eq(catalogCandidate.gameId, gameId), eq(catalogCandidate.recordHash, recordHash))).get();
  if (existing) {
    if (existing.status === 'open' && existing.reason === 'Zuordnung belegt' && reason !== existing.reason)
      db.update(catalogCandidate).set({ reason }).where(eq(catalogCandidate.id, existing.id)).run();
    run.counts.candidates[existing.status === 'open' ? 'alreadyOpen' : 'alreadyDecided']++; return;
  }
  db.insert(catalogCandidate).values({ id: newLocalId(), gameId, kind: record.type, record, recordHash, reason, createdAt: run.now }).run();
  run.counts.candidates.created++;
}
function owner(db: Db, key: SourceKey): string | undefined {
  return db.select({ id: catalogSourceKey.itemId }).from(catalogSourceKey).where(and(eq(catalogSourceKey.source, key.source), eq(catalogSourceKey.externalId, key.externalId))).get()?.id;
}
function newCatalogId(db: Db, keyspace: 'set' | 'item', gameId: string, keys: SourceKey[]): string | null {
  const ids = packageIdsForKeys(db, keyspace, gameId, keys);
  if (ids.size > 1) return null;
  const id = [...ids][0]; if (!id) return newLocalId();
  const table = keyspace === 'set' ? catalogSet : catalogItem;
  const alias = keyspace === 'set' ? catalogSetAlias : catalogAlias;
  if (db.select().from(table).where(eq(table.id, id)).get() || db.select().from(alias).where(eq(alias.oldId, id)).get()) return null;
  return id;
}
function applyRecord(db: Db, run: ApplyRun, record: CatalogRecord) {
  const m = run.game.manifest; const gameId = m.id; const now = run.now;
  if (record.type === 'card' || record.type === 'sealed') record = { ...record, origin: itemFieldOrigin(record.origin) };
  if ('origin' in record) {
    const sources = [OWN_ORIGIN, ...Object.keys(m.sources)];
    if (Object.values(record.origin).some(s => !sources.includes(s))) throw new Error('Unbekannte Feldherkunft');
  }
  const sources = gameSources(m);
  function validKeys(keys: SourceKey[]) {
    return keys.length > 0 && new Set(keys.map(k => `${k.source}/${k.externalId}`)).size === keys.length
      && keys.every(k => sources.some(s => s.id === k.source) && (sources.find(s => s.id === k.source)!.keys === 'many' || keys.filter(other => other.source === k.source).length === 1));
  }
  function preserveKeys(keys: SourceKey[], old: SourceKey[]) {
    return [...keys, ...old.filter(k => !keys.some(next => next.source === k.source))];
  }
  if (record.type === 'set') {
    if (!validKeys(record.keys) || !record.keys.some(k => k.source === m.primarySource)) { candidate(db, run, record, 'Quell-Schlüssel ungültig'); return; }
    const owners = new Set(record.keys.map(k => resolveSet(db, gameId, k)).filter((id): id is string => id !== null));
    if (owners.size > 1) { candidate(db, run, record, 'Zuordnung belegt'); return; }
    const id = [...owners][0];
    const identity = db.select().from(catalogSet).where(and(eq(catalogSet.gameId, gameId), eq(catalogSet.code, record.code))).get();
    if (identity && identity.id !== id) { candidate(db, run, record, 'Dublette'); return; }
    // A source key is global, including when another game already owns it.
    if (record.keys.some(k => db.select().from(catalogSetKey).where(and(eq(catalogSetKey.source, k.source), eq(catalogSetKey.externalId, k.externalId))).get()?.setId !== undefined && !resolveSet(db, gameId, k))) { candidate(db, run, record, 'Zuordnung belegt'); return; }
    let setId: string | undefined = id;
    if (!setId) {
      setId = newCatalogId(db, 'set', gameId, record.keys) ?? undefined;
      if (!setId) { candidate(db, run, record, 'Paket-ID belegt'); return; }
      db.insert(catalogSet).values({ id: setId, gameId, code: record.code, slug: `${gameId}/${record.code}`, nameEn: record.nameEn, nameDe: record.nameDe, releaseDate: record.releaseDate, fieldOrigin: record.origin, createdAt: now, updatedAt: now }).run();
      db.insert(catalogSetImport).values({ setId, status: 'partial', itemCount: record.itemCount ?? 0, detailHash: record.detailHash }).run(); run.counts.sets.inserted++;
    } else {
      db.update(catalogSet).set({ nameEn: record.nameEn, nameDe: record.nameDe ?? null, releaseDate: record.releaseDate ?? null, fieldOrigin: record.origin, updatedAt: now }).where(eq(catalogSet.id, setId)).run();
      const state = db.select().from(catalogSetImport).where(eq(catalogSetImport.setId, setId)).get()!;
      const changed = state.itemCount !== (record.itemCount ?? 0) || state.detailHash !== (record.detailHash ?? null);
      db.update(catalogSetImport).set({ status: changed ? 'partial' : state.status, itemCount: record.itemCount ?? 0, detailHash: record.detailHash ?? null }).where(eq(catalogSetImport.setId, setId)).run(); run.counts.sets.updated++;
    }
    const old = db.select({ source: catalogSetKey.source, externalId: catalogSetKey.externalId }).from(catalogSetKey).where(eq(catalogSetKey.setId, setId)).all();
    db.delete(catalogSetKey).where(eq(catalogSetKey.setId, setId)).run();
    for (const key of preserveKeys(record.keys, old)) db.insert(catalogSetKey).values({ setId, ...key }).run();
    return;
  }
  const setId = resolveSet(db, gameId, record.setKey);
  if (record.type === 'set-complete') {
    if (!setId) throw new Error('Set fehlt bei set-complete');
    db.update(catalogSetImport).set({ status: 'complete', detailsAt: now, detailsVersion: CATALOG_DETAILS_VERSION }).where(eq(catalogSetImport.setId, setId)).run(); run.counts.setsCompleted++; return;
  }
  let keys = record.type === 'card' ? record.sourceKeys : record.keys;
  if (!validKeys(keys)) { candidate(db, run, record, 'Quell-Schlüssel ungültig'); return; }
  let prices = record.priceKeys.map(p => ({ ...p, variant: 'variant' in p ? p.variant : '' }));
  const rules = record.type === 'card' ? m.priceKeys : { '': m.sealedPriceKeys };

  // Full games may load sealed products from a separate product-list source.
  const sealedSource = record.type === 'sealed' ? record.category.source : undefined;
  const primarySource = record.type === 'card' || keys.some(k => k.source === m.primarySource) ? m.primarySource
    : keys.some(k => k.source === sealedSource) ? sealedSource : undefined;
  // A sealed partial refresh may only supply another known source's keys.
  const primary = primarySource ? keys.filter(k => k.source === primarySource) : keys;
  // Sealed has no print identity: any existing key identifies the same product.
  const owners = new Set((record.type === 'card' ? primary : keys).map(k => owner(db, k)).filter((id): id is string => id !== undefined));
  if (owners.size > 1) { candidate(db, run, record, 'Zuordnung belegt'); return; }
  let itemId: string | undefined = [...owners][0];
  // Katalogkorrekturen (Spec Katalog korrigieren §4): sobald das Objekt über seine Schlüssel gefunden ist, vor Druckprüfung und Hash.
  if (itemId) record = correctRecord(db, itemId, record);
  if (record.type === 'card') {
    if (!setId) { candidate(db, run, record, 'Set unbekannt'); return; }
    if (!numberKey(record.number)) { candidate(db, run, record, 'Nummer fehlt'); return; }
    if (!record.variants.length || record.variants.some(v => !m.variants.some(known => known.id === v))) { candidate(db, run, record, 'Variante unbekannt'); return; }
    if (!primary.length) { candidate(db, run, record, 'Primär-Schlüssel fehlt'); return; }
    const identity = `${setId}/${numberKey(record.number)}`;
    const seenPrimary = run.seen.get(identity);
    const byNumber = db.select({ id: catalogItem.id }).from(catalogItem).where(and(eq(catalogItem.gameId, gameId), eq(catalogItem.setId, setId), eq(catalogItem.numberKey, numberKey(record.number)), eq(catalogItem.kind, 'card'), notInArray(catalogItem.id, db.select({ id: catalogAlias.oldId }).from(catalogAlias)))).get();
    // Primärschlüsselwechsel (Spec Katalog korrigieren §4): neben der Karte an der Quellnummer zählen Karten, deren Nummernkorrektur diese
    // Quellnummer als Quellbasis hat, auch wenn an der Quellnummer schon eine andere Karte steht. Der Beleg entscheidet zwischen ihnen.
    const prints = itemId ? (byNumber ? [byNumber] : [])
      : [...(byNumber ? [byNumber] : []), ...cardsWithSourceNumber(db, gameId, setId, numberKey(record.number)).filter(id => id !== byNumber?.id).map(id => ({ id }))];
    let print = prints[0];
    let provedSwitch = false;
    if (print && !itemId) {
      const packageProof = packageIdsForKeys(db, 'item', gameId, primary);
      // Identity only selects the collision. Another key must positively identify its owner.
      const proved = prints.find(p => (keys.some(k => k.source !== m.primarySource && owner(db, k) === p.id) || packageProof.has(p.id)) && [...packageProof].every(id => id === p.id));
      if (proved) { print = proved; itemId = proved.id; provedSwitch = true; record = correctRecord(db, itemId, record); }
    }
    if (print && print.id !== itemId || seenPrimary && seenPrimary !== primary[0].externalId && !provedSwitch) { candidate(db, run, record, 'Dublette'); return; }
  } else {
    if (record.category.source !== m.sealedCategories.source || !m.sealedCategories.map[record.category.value]) { run.counts.skipped.category++; return; }
    if (!primary.length) { candidate(db, run, record, 'Primär-Schlüssel fehlt'); return; }
  }
  if (prices.some(p => !rules[p.variant]?.some(r => r.source === p.source && r.field === p.field) || record.type === 'card' && !record.variants.includes(p.variant)) || new Set(prices.map(p => `${p.variant}/${p.source}/${p.field}`)).size !== prices.length) { candidate(db, run, record, 'Preis-Schlüssel ungültig'); return; }
  const existing = itemId ? db.select().from(catalogItem).where(eq(catalogItem.id, itemId)).get() : undefined;
  if (existing && (existing.gameId !== gameId || existing.kind !== record.type)) { candidate(db, run, record, 'Zuordnung belegt'); return; }
  const primaryIds = itemId ? new Set([itemId]) : packageIdsForKeys(db, 'item', gameId, primary);
  const targetId = primaryIds.size === 1 ? [...primaryIds][0] : itemId;
  const ambiguous = keys.flatMap(k => {
    if (k.source === primarySource) return [];
    // keyOnly packages can already assign the key before its owner is materialized.
    const id = owner(db, k) ?? (targetId ? [...packageIdsForKeys(db, 'item', gameId, [k])].find(id => id !== targetId) : undefined);
    return id !== undefined && id !== targetId ? [{ ...k, ownerId: id }] : [];
  });
  const isAmbiguous = (key: SourceKey) => ambiguous.some(k => k.source === key.source && k.externalId === key.externalId);
  keys = keys.filter(k => !isAmbiguous(k));
  prices = prices.filter(p => !isAmbiguous(p));
  // An override released these keys (records.ts `withdrawnKeys`); never the primary key, which identifies the object.
  const withdrawn = record.type === 'card' ? (record.withdrawnKeys ?? []).filter(k => k.source !== primarySource) : [];
  const isWithdrawn = (key: SourceKey) => withdrawn.some(k => k.source === key.source && k.externalId === key.externalId);
  keys = keys.filter(k => !isWithdrawn(k)); prices = prices.filter(p => !isWithdrawn(p));
  const reportAmbiguous = (id: string) => run.counts.ambiguousKeys.push(...ambiguous.map(k => ({ ...k, itemId: id })));
  const targetSetId = record.type === 'sealed' ? setId ?? existing?.setId ?? null : setId;
  const values = {
    gameId, kind: record.type, setId: targetSetId, number: record.type === 'card' ? record.number : null, numberKey: record.type === 'card' ? numberKey(record.number) : null,
    slug: `${gameId}/${targetSetId ? db.select({ code: catalogSet.code }).from(catalogSet).where(eq(catalogSet.id, targetSetId)).get()!.code : 'products'}/${record.type === 'card' ? numberKey(record.number) : normalizeSearch(record.nameEn).replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'product'}`,
    nameEn: record.nameEn, nameDe: record.type === 'card' ? record.nameDe ?? null : null,
    nameSearch: normalizeSearch(`${record.nameEn} ${record.type === 'card' ? record.nameDe ?? '' : ''}`),
    rarity: record.type === 'card' ? record.rarity ?? null : null, imageRef: record.type === 'card' ? record.imageRef ?? null : null, variants: record.type === 'card' ? record.variants : null,
    category: record.type === 'sealed' ? m.sealedCategories.map[record.category.value] : null,
    languages: record.type === 'sealed' ? record.languages ?? null : null, editionNote: record.type === 'sealed' ? record.editionNote ?? null : null,
    releaseDate: record.type === 'sealed' ? record.releaseDate ?? null : null, fieldOrigin: record.origin,
  };
  if (existing) {
    const oldKeys = db.select({ source: catalogSourceKey.source, externalId: catalogSourceKey.externalId }).from(catalogSourceKey).where(eq(catalogSourceKey.itemId, existing.id)).all();
    const oldPrices = db.select({ variant: catalogPriceKey.variant, source: catalogPriceKey.source, externalId: catalogPriceKey.externalId, field: catalogPriceKey.field }).from(catalogPriceKey).where(eq(catalogPriceKey.itemId, existing.id)).all();
    // Omitted keys survive ordinary refreshes, but an explicit register revocation must let a correction release its old key.
    // The primary key identifies this object and is never released here; otherwise the record would lose its identity.
    const revoked = db.select().from(catalogPackageRevocation).where(and(eq(catalogPackageRevocation.gameId, gameId), eq(catalogPackageRevocation.keyspace, 'item'), eq(catalogPackageRevocation.wrongId, existing.id))).all();
    keys = preserveKeys(keys, oldKeys.filter(k => !isWithdrawn(k))).filter(k => !isAmbiguous(k) && (k.source === primarySource || !revoked.some(r => r.source === k.source && r.externalId === k.externalId)));
    prices.push(...oldPrices.filter(p => !isAmbiguous(p) && !isWithdrawn(p) && !prices.some(next => next.variant === p.variant && next.source === p.source && next.field === p.field)));
    const oldValues = Object.fromEntries(Object.keys(values).map(k => [k, existing[k as keyof typeof existing]]));
    if (canonicalHash({ values: oldValues, sourceKeys: oldKeys, priceKeys: oldPrices }) === canonicalHash({ values, sourceKeys: keys, priceKeys: prices })) { run.counts.items.unchanged++; reportAmbiguous(existing.id); return existing.id; }
    db.update(catalogItem).set({ ...values, updatedAt: now }).where(eq(catalogItem.id, existing.id)).run(); run.counts.items.updated++;
  } else {
    itemId = newCatalogId(db, 'item', gameId, keys) ?? undefined;
    if (!itemId) { candidate(db, run, record, 'Paket-ID belegt'); return; }
    db.insert(catalogItem).values({ id: itemId, ...values, createdAt: now, updatedAt: now }).run(); run.counts.items.inserted++;
  }
  if (record.type === 'card') run.seen.set(`${setId}/${numberKey(record.number)}`, keys.find(k => k.source === m.primarySource)!.externalId);
  db.delete(catalogSourceKey).where(eq(catalogSourceKey.itemId, itemId!)).run();
  for (const k of keys) db.insert(catalogSourceKey).values({ itemId: itemId!, ...k }).run();
  db.delete(catalogPriceKey).where(eq(catalogPriceKey.itemId, itemId!)).run();
  for (const p of prices) db.insert(catalogPriceKey).values({ itemId: itemId!, ...p }).run();
  reportAmbiguous(itemId!); return itemId;
}
export function applyBatch(db: Db, run: ApplyRun, records: CatalogRecord[]): void {
  if (records.length > 500) throw new Error('Stapel darf höchstens 500 Datensätze enthalten');
  const counts = structuredClone(run.counts); const seen = new Map(run.seen);
  try {
    runInTransaction(db, tx => {
      if (!tx.select().from(catalogGame).where(eq(catalogGame.id, run.game.manifest.id)).get()) throw new Error('Spiel fehlt');
      for (const input of records) {
        const record = catalogRecordSchema.parse(input);
        const itemId = applyRecord(tx, run, record);
        if (itemId) tx.update(catalogCandidate).set({ status: 'approved', decidedAt: run.now, reason: 'automatisch nach Regeländerung', itemId })
          .where(and(eq(catalogCandidate.gameId, run.game.manifest.id), eq(catalogCandidate.status, 'open'), eq(catalogCandidate.reason, 'Zuordnung belegt'), eq(catalogCandidate.recordHash, canonicalHash(record)))).run();
      }
    });
  } catch (error) { run.counts = counts; run.seen = seen; throw error; }
}
