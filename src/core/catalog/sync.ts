import { mergeOwnProductsByKey } from '../userdata/instance/collection';
import { runInTransaction } from '../db/tx';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { and, asc, desc, eq, lt, notInArray, exists, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { openDatabase, closeDatabase } from '../db/client';
import { catalogCandidate, catalogGame, catalogItem, catalogSourceKey, catalogSet, catalogSetImport, catalogSetKey } from '../db/schema/catalog';
import { gameModules } from '../modules/games';
import { gameSources } from '../modules/sources';
import { createSourceFetcher } from './fetch';
import { applyBatch, CATALOG_DETAILS_VERSION, createApplyRun, resolveSet } from './apply';
import { createCatalogBudget, type CatalogBudget } from './budget';
import { catalogRecordSchema, sourceKeySchema, type CatalogRecord } from './records';
const unavailableRecordSchema = sourceKeySchema.extend({ reason: z.enum(['network', 'rate-limit', 'server']) });
const invalidRecordSchema = sourceKeySchema.extend({ reason: z.enum(['not-found', 'schema']) });
/**
 * Vollständige Sets mit älterem Stand der Kartendaten (Spec Bilder B1b), die ein Lauf ganz nachlädt: dieser Standard oder
 * `detailsUpgradePerRun` im Manifest (Magic 100, dort kostet ein Set einen Abruf, bei Pokémon einen je Karte). Sie zählen zum
 * Refresh-Budget der Loader (`setsToRefresh(10)`); ein Platz bleibt für später gelieferte Bildverweise frei.
 */
export const DETAILS_UPGRADE_PER_RUN = 10;
export async function syncGame(opts: { dataDir: string; gameId: string; version: string; signal: AbortSignal; fetchImpl?: typeof fetch; cacheDir?: string; onRecord?: (record: CatalogRecord) => void; timings?: { fetchMs: number; reconcileMs: number }; budget?: CatalogBudget; deadlineMs?: number; now?: () => number; sleep?: (ms: number, signal: AbortSignal) => Promise<void>; batchSleep?: (ms: number, signal: AbortSignal) => Promise<void> }) {
  const syncStartedAt = performance.now(); const fetchStartedAt = opts.timings?.fetchMs ?? 0;
  const game = gameModules().find(g => g.manifest.id === opts.gameId);
  if (!game) throw Object.assign(new Error('Spiel nicht gefunden'), { code: 'NOT_FOUND' });
  const db = await openDatabase(opts.dataDir); const run = createApplyRun(game, { now: new Date() });
  const budget = opts.budget ?? createCatalogBudget(opts); const setBudget = budget.forGame(opts.gameId);
  const signal = AbortSignal.any([opts.signal, budget.signal]);
  const batchSleep = opts.batchSleep ?? (async (ms: number, abort: AbortSignal) => { await setTimeout(ms, undefined, { signal: abort }); });
  // Nachladen verteilt auf die normalen Läufe, die neuesten Sets zuerst (SQLite sortiert fehlende Daten bei DESC ans Ende);
  // die übrigen alten Sets gelten bis zu ihrem Lauf als vollständig.
  // Reserve one slot for later image metadata, even while old detail versions are being upgraded.
  // Recent releases go first, newest on their first retry, then rotating by last attempt.
  const recentSince = new Date(budget.now()); recentSince.setUTCDate(recentSince.getUTCDate() - 90);
  const recentDate = recentSince.toISOString().slice(0, 10);
  const imageRetry = gameSources(game.manifest).find(s => s.id === game.manifest.primarySource)?.images
    ? db.select({ id: catalogSet.id, source: catalogSetKey.source, externalId: catalogSetKey.externalId, releaseDate: catalogSet.releaseDate, createdAt: catalogSet.createdAt, detailsAt: catalogSetImport.detailsAt }).from(catalogSetImport)
      .innerJoin(catalogSet, eq(catalogSet.id, catalogSetImport.setId)).innerJoin(catalogSetKey, eq(catalogSetKey.setId, catalogSet.id))
      .where(and(eq(catalogSet.gameId, opts.gameId), eq(catalogSetKey.source, game.manifest.primarySource), eq(catalogSetImport.status, 'complete'), eq(catalogSetImport.detailsVersion, CATALOG_DETAILS_VERSION),
        exists(db.select({ id: catalogItem.id }).from(catalogItem).where(and(eq(catalogItem.setId, catalogSet.id), eq(catalogItem.kind, 'card'), isNull(catalogItem.imageRef))))))
      .all().sort((a, b) => {
        const recentA = a.releaseDate !== null && a.releaseDate >= recentDate;
        const recentB = b.releaseDate !== null && b.releaseDate >= recentDate;
        if (recentA !== recentB) return recentA ? -1 : 1;
        if (recentA) {
          // The first import completes at createdAt; a later detailsAt records a retry.
          const triedA = a.detailsAt !== null && a.detailsAt > a.createdAt;
          const triedB = b.detailsAt !== null && b.detailsAt > b.createdAt;
          if (triedA !== triedB) return triedA ? 1 : -1;
          if (!triedA) return (b.releaseDate ?? '').localeCompare(a.releaseDate ?? '') || a.id.localeCompare(b.id);
        }
        return (a.detailsAt ?? '').localeCompare(b.detailsAt ?? '') || (recentA ? (b.releaseDate ?? '').localeCompare(a.releaseDate ?? '') : 0) || a.id.localeCompare(b.id);
      }).slice(0, 1) : [];
  const upgrade = new Set(db.select({ id: catalogSet.id }).from(catalogSetImport).innerJoin(catalogSet, eq(catalogSet.id, catalogSetImport.setId))
    .where(and(eq(catalogSet.gameId, opts.gameId), eq(catalogSetImport.status, 'complete'), lt(catalogSetImport.detailsVersion, CATALOG_DETAILS_VERSION)))
    .orderBy(desc(catalogSet.releaseDate), asc(catalogSet.id)).limit(Math.max(0, (game.manifest.detailsUpgradePerRun ?? DETAILS_UPGRADE_PER_RUN) - imageRetry.length)).all().map(r => r.id));
  setBudget.plan(db.select({ source: catalogSetKey.source, externalId: catalogSetKey.externalId }).from(catalogSetKey).innerJoin(catalogSet, eq(catalogSet.id, catalogSetKey.setId)).where(eq(catalogSet.gameId, opts.gameId)).all());
  const startedSets = new Set<string>(); const completeSets = new Set<string>(); const unavailableSets = new Map<string, z.infer<typeof sourceKeySchema>>(); let batch: CatalogRecord[] = [];
  async function flush() {
    if (!batch.length) return; opts.signal.throwIfAborted(); applyBatch(db, run, batch);
    for (const record of batch) if (record.type === 'set-complete') completeSets.add(JSON.stringify(record.setKey));
    batch = [];
    // Give competing instance writers a chance between bounded synchronous transactions.
    await batchSleep(50, opts.signal);
  }
  function markPartial() {
    for (const key of [...unavailableSets.values(), ...budget.report(opts.gameId).openSets]) {
      const setId = resolveSet(db, opts.gameId, key);
      if (setId) db.update(catalogSetImport).set({ status: 'partial' }).where(eq(catalogSetImport.setId, setId)).run();
    }
  }
  try {
    budget.check();
    const pending = db.select({ record: catalogCandidate.record }).from(catalogCandidate)
      .where(and(eq(catalogCandidate.gameId, opts.gameId), eq(catalogCandidate.status, 'open'), eq(catalogCandidate.reason, 'Zuordnung belegt'))).all();
    for (let offset = 0; offset < pending.length; offset += 100) {
      opts.signal.throwIfAborted(); budget.check();
      const records = pending.slice(offset, offset + 100).flatMap(c => { const parsed = catalogRecordSchema.safeParse(c.record); return parsed.success && (parsed.data.type === 'card' || parsed.data.type === 'sealed') ? [parsed.data] : []; });
      applyBatch(db, run, records);
      await batchSleep(50, opts.signal);
    }
    const fetcher = createSourceFetcher({ sources: gameSources(game.manifest), cacheDir: opts.cacheDir ?? join(opts.dataDir, 'cache/sources'), version: opts.version, signal, fetchImpl: opts.fetchImpl, now: budget.now, sleep: budget.wait });
    for await (const record of game.load({ ...fetcher, async fetchJson(source, url, options) {
      const start = performance.now();
      try { return await fetcher.fetchJson(source, url, options); }
      finally { if (opts.timings) opts.timings.fetchMs += performance.now() - start; }
    }, signal, budget: { ...setBudget, sourceStopped: budget.sourceStopped }, known: {
      async cardSets(source) {
        // Flush before reading so the final card batch participates in the same snapshot.
        await flush();
        return db.select({ externalId: catalogSourceKey.externalId, setExternalId: catalogSetKey.externalId }).from(catalogSourceKey)
          .innerJoin(catalogItem, eq(catalogItem.id, catalogSourceKey.itemId)).innerJoin(catalogSetKey, eq(catalogSetKey.setId, catalogItem.setId))
          .where(and(eq(catalogItem.gameId, opts.gameId), eq(catalogItem.kind, 'card'), eq(catalogSourceKey.source, source), eq(catalogSetKey.source, game.manifest.primarySource)))
          .all().map(r => ({ externalId: r.externalId, setKey: { source: game.manifest.primarySource, externalId: r.setExternalId } }));
      },
      async setState(key) {
        const setId = resolveSet(db, opts.gameId, key); if (!setId) return null;
        const s = db.select().from(catalogSetImport).where(eq(catalogSetImport.setId, setId)).get();
        return s ? { status: s.detailsVersion < CATALOG_DETAILS_VERSION && upgrade.has(setId) ? 'partial' : s.status, itemCount: s.itemCount, detailHash: s.detailHash, detailsAt: s.detailsAt } : null;
      },
      async setsToRefresh(limit) {
        const retry = imageRetry.slice(0, Math.max(0, limit));
        limit = Math.max(0, Math.min(100, limit) - upgrade.size - retry.length);
        if (!limit) return retry.map(({ source, externalId }) => ({ source, externalId }));
        const rest = db.select({ source: catalogSetKey.source, externalId: catalogSetKey.externalId }).from(catalogSetImport)
          .innerJoin(catalogSet, eq(catalogSet.id, catalogSetImport.setId)).innerJoin(catalogSetKey, eq(catalogSetKey.setId, catalogSet.id))
          .where(and(eq(catalogSet.gameId, opts.gameId), eq(catalogSetKey.source, game.manifest.primarySource), eq(catalogSetImport.status, 'complete'), notInArray(catalogSet.id, [...upgrade, ...retry.map(s => s.id)])))
          .orderBy(asc(catalogSetImport.detailsAt), asc(catalogSet.id)).limit(limit).all();
        return [...retry.map(({ source, externalId }) => ({ source, externalId })), ...rest];
      },
    }, log(message) {
      // Structured counters from a loader; other informational messages carry no catalog state.
      try {
        const event = JSON.parse(message);
        if (Number.isSafeInteger(event.excludedSets) && event.excludedSets > 0) run.counts.skipped.excludedSets += event.excludedSets;
        if (Number.isSafeInteger(event.skippedCategory) && event.skippedCategory > 0) run.counts.skipped.category += event.skippedCategory;
        if (Number.isSafeInteger(event.skippedNoKey) && event.skippedNoKey > 0) run.counts.skipped.noKey += event.skippedNoKey;
        const unavailable = unavailableRecordSchema.safeParse(event.unavailable); const setKey = sourceKeySchema.safeParse(event.setKey);
        if (unavailable.success && setKey.success) {
          run.counts.skipped.unavailable++; run.counts.unavailableRecords.push(unavailable.data);
          unavailableSets.set(JSON.stringify(setKey.data), setKey.data);
          budget.recordUnavailable(opts.gameId, unavailable.data, setKey.data);
        }
        const invalid = invalidRecordSchema.safeParse(event.invalid);
        if (invalid.success) { run.counts.skipped.invalid++; run.counts.invalidRecords.push(invalid.data); }
      } catch { /* plain log */ }
    } })) {
      opts.signal.throwIfAborted(); budget.check();
      if (record.type === 'set-complete' && unavailableSets.has(JSON.stringify(record.setKey))) continue;
      const parsed = catalogRecordSchema.safeParse(record);
      if (!parsed.success) {
        const candidate = record?.type === 'card' && Array.isArray(record.sourceKeys) ? record.sourceKeys.find(k => k?.source === game.manifest.primarySource)
          : record?.type === 'set' || record?.type === 'sealed' ? record.keys?.[0] : undefined;
        const key = sourceKeySchema.safeParse(candidate);
        run.counts.skipped.invalid++;
        run.counts.invalidRecords.push({ ...(key.success ? key.data : { source: game.manifest.primarySource, externalId: 'unknown' }), reason: 'schema' });
        continue;
      }
      if (record.type === 'set-complete') setBudget.finish(record.setKey);
      opts.onRecord?.(parsed.data);
      if (record.type === 'set') { await flush(); startedSets.clear(); for (const key of record.keys) startedSets.add(JSON.stringify(key)); }
      // Stay below the contract's 500-record ceiling so individual locks also remain short
      // on slower hosts. Authentication may need several separate writes per request.
      batch.push(parsed.data); if (record.type === 'set' || record.type === 'set-complete' || batch.length === 100) await flush();
    }
    await flush(); opts.signal.throwIfAborted();
    markPartial();
    runInTransaction(db, tx => mergeOwnProductsByKey(tx, opts.gameId));
    db.update(catalogGame).set({ lastSyncAt: new Date().toISOString() }).where(eq(catalogGame.id, opts.gameId)).run();
    return { ...run.result(), budget: budget.report(opts.gameId) };
  } catch (error) {
    const deadline = budget.signal.aborted && !opts.signal.aborted;
    if (deadline) await flush();
    markPartial();
    for (const key of startedSets) {
      if (completeSets.has(key)) continue;
      const setId = resolveSet(db, opts.gameId, JSON.parse(key));
      if (setId) db.update(catalogSetImport).set({ status: 'partial' }).where(eq(catalogSetImport.setId, setId)).run();
    }
    if (!deadline) throw error;
    return { ...run.result(), budget: budget.report(opts.gameId) };
  } finally {
    if (!opts.budget) budget.dispose(); await closeDatabase(db);
    if (opts.timings) opts.timings.reconcileMs += performance.now() - syncStartedAt - (opts.timings.fetchMs - fetchStartedAt);
  }
}
