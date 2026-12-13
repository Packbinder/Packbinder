import { createHash } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import { runInTransaction } from '../db/tx';
import { pricesDirFor, type PriceDb, type QuarantineEntry } from '../db/prices/file';
import { priceFetch } from '../db/schema/pricing';
import { gameModules } from '../modules/games';
import { gameSources } from '../modules/sources';
import type { SourceModule } from '../modules/source-module';
import { priceOutlierThreshold, sourceEnabled } from '../settings';
import { withGuideFile } from './guide-file';
import { requestBudget } from './source-requests';
import { priceReferences, withReferences } from './references';
import { priceScope } from './visibility';
import { ambiguousPriceKeys } from '../userdata/instance/pricing';
import { openForImport, type FileRelease } from './store/files';
import { beginImport, recomputeAfterUpgrade, recordImportFailure, recordUnchanged, sourceState, type ScopeEntry } from './store/import';
import { pricesMigrated } from './store/markers';
import { finishPriceMigration, migrateGamePrices, type MigrationOutcome } from './store/migrate';
import { withPriceRead } from './store/read';
import { calendarDay } from './day';
import { refreshProductImages } from '../images/products';
export { calendarDay };
export type PriceHint = 'fetch-failed' | 'stale' | 'source-off';
/** Zugelassener Wert einer Reihe an Tag D über die Preis-Repository-Schicht (je Aufruf eine Lesetransaktion; Sitzungen je Berechnung: `withPriceRead`). */
export function marketPrice(db: Db, key: { gameId: string; source: string; externalId: string; field: string; day: string }, maxAgeDays = 7): { minor: number | null; priceDay: string | null; hints: PriceHint[] } {
  return withPriceRead(db, { day: key.day, maxAgeDays }, read => read.admitted(key));
}
/** `unchanged`: Datenstand der Quelle seit dem letzten vollständigen Import gleich, Tag `ok` ohne Neuladen (Spec Preise §7.2). */
type SourceResult = { status: 'ok' | 'error' | 'off'; stored: number; dataCreatedAt: string | null; error: string | null; unchanged?: true; /** Mehrdeutige Schlüssel (Quellen mit `exclusivePriceKeys`), abgelehnt. */ ambiguous?: number };
// Umfang als ordnungsunabhängige Prüfsumme (Summe der Einzel-Hashes, dazu die Anzahl), berechnet beim Vorbereiten des Imports.
function fingerprint(scope: Iterable<ScopeEntry>) {
  let sum = 0n; let count = 0;
  return {
    *entries(): Iterable<ScopeEntry> {
      for (const entry of scope) {
        sum = (sum + BigInt(`0x${createHash('sha256').update(`${entry.externalId}\t${entry.field}\t${entry.history === false ? 0 : 1}`).digest('hex').slice(0, 16)}`)) & 0xffffffffffffffffn; count++;
        yield entry;
      }
    },
    value: () => `${count}:${sum.toString(16)}`,
  };
}
/**
 * Preise eines Spiels abrufen. Vorher zieht das Spiel einmalig aus `price_point` in seine Preisdatei um; danach schreibt der
 * Import nur dort (Staging, eine Übernahme). Ist der Umzug nicht vollständig markiert (kein Platz, Abweichung, Fehler), gibt es
 * für dieses Spiel keinen neuen Stand, weder in `price_point` noch in `price_fetch` (Spec Preise §4.5): Der Altadapter liest
 * weiter die alten Punkte, der nächste Lauf versucht den Umzug erneut. `price_fetch` spiegelt den Abruf für Protokoll und Anzeige.
 */
export async function syncPrices(opts: { db: Db; gameId: string; signal: AbortSignal; now?: Date; timezone?: string; version?: string; sources?: readonly SourceModule[]; fetchImpl?: typeof fetch; files?: FileRelease; freeBytes?: (dir: string) => number }) {
  const { db, gameId, signal } = opts; const now = opts.now ?? new Date(); const day = calendarDay(now, opts.timezone);
  const game = gameModules().find(g => g.manifest.id === gameId); if (!game) throw Error(`Unbekanntes Spiel: ${gameId}`);
  const results: Record<string, SourceResult> = {};
  let migration: MigrationOutcome | { gameId: string; status: 'error'; error: string };
  try { migration = await migrateGamePrices(db, gameId, { files: opts.files, freeBytes: opts.freeBytes, now }); }
  catch (e) { signal.throwIfAborted(); migration = { gameId, status: 'error', error: (e as Error).message }; }
  let file: PriceDb | null = null; let quarantined: QuarantineEntry | null = null; let fileError: string | null = null;
  if (!pricesMigrated(db, gameId)) {
    for (const source of opts.sources ?? gameSources(game.manifest)) if (source.priceGuide) results[source.id] = { status: 'error', stored: 0, dataCreatedAt: null, error: 'PRICES_MIGRATION_PENDING' };
    return { gameId, day, sources: results, migration, quarantined, pricesMigrated: false };
  }
  try {
    ({ db: file, quarantined } = await openForImport(pricesDirFor(db), gameId, { files: opts.files, now }));
    // Nach dem Umbau von Version 2: jüngsten Tag je Quelle zustandslos neu bewerten (Spec Preise §5).
    recomputeAfterUpgrade(file, (opts.sources ?? gameSources(game.manifest)).filter(s => s.priceGuide).map(s => ({ source: s.id, currency: s.currency, references: priceReferences(game.manifest, s.id) })), priceOutlierThreshold(db));
  }
  catch (e) { signal.throwIfAborted(); fileError = `Preisdatei: ${(e as Error).message}`; }
  try {
    for (const source of opts.sources ?? gameSources(game.manifest)) {
      if (!source.priceGuide) continue; signal.throwIfAborted();
      // Eine Quelle liefert genau eine Währung (Vertrag `currency`); ihre Reihen stehen unter dieser Währung (Spec Preise §7.4).
      const fields = source.capabilities.prices.fields; const currency = source.currency ?? 'EUR';
      // Umfang nach dem Profil der Instanz (Spec Preise §2), nur Felder der Quelle; die Referenzen der Wertfelder kommen dazu.
      const scope = (function* () { for (const entry of priceScope(db, gameId, source.id)) if (fields[entry.field]) yield entry; })();
      let status: SourceResult['status'] = sourceEnabled(db, source.id, source) ? 'ok' : 'off'; let error: string | null = fileError; let dataCreatedAt: string | null = null; let stored = 0;
      let unchanged = false as boolean;
      if (status === 'ok' && fileError) status = 'error';
      if (status === 'ok') {
        try {
          const references = priceReferences(game.manifest, source.id); const config = game.manifest.sources[source.id] ?? {};
          const print = fingerprint(withReferences(scope, references));
          const job = file ? beginImport(file, { source: source.id, currency, scope: print.entries(), requireMatch: true, outliers: { references, threshold: priceOutlierThreshold(db) } }) : null;
          if (print.value() === '0:0') throw Error('PRICE_SCOPE_EMPTY');
          const version: { state?: string } = {};
          await withGuideFile(source, { signal, version: opts.version ?? '0.1.0', fetchImpl: opts.fetchImpl, budget: requestBudget(db, source) }, async ctx => {
            // Datenstand unverändert und gleicher Umfang: kein Neuladen, der Tag gilt als ok (Spec Preise §7.2). Der Marker steht nur
            // nach einem vollständigen Import; ein Fehler zieht ihn nie vor.
            if (source.priceGuideVersion) {
              version.state = JSON.stringify({ version: await source.priceGuideVersion(ctx, config), scope: print.value() });
              if (file && sourceState(file, source.id) === version.state && recordUnchanged(file, { source: source.id, day, publishedAt: now.toISOString() })) { unchanged = true; return; }
            }
            for await (const row of source.priceGuide!(ctx, config)) {
              signal.throwIfAborted();
              if (!job) continue;
              const picked: Record<string, unknown> = {}; for (const field of Object.keys(fields)) if (Object.hasOwn(row.fields, field)) picked[field] = row.fields[field]; job.add(row.externalId, picked);
            }
            dataCreatedAt = source.priceGuideCreatedAt?.(ctx.metadata) ?? null;
          });
          signal.throwIfAborted();
          if (unchanged) dataCreatedAt = source.priceGuideCreatedAt?.({ lastUpdated: (JSON.parse(version.state!) as { version: string }).version }) ?? null;
          else stored = job ? job.commit({ day, now, dataCreatedAt, ...(version.state !== undefined && { state: version.state }) }).stored : 0;
        } catch (e) { signal.throwIfAborted(); status = 'error'; error = (e as Error).message; stored = 0; }
      }
      if (file && status !== 'ok') recordImportFailure(file, { source: source.id, day, now, status, error });
      signal.throwIfAborted();
      runInTransaction(db, tx => {
        const latestAttempt = { lastAttemptedAt: now.toISOString(), lastError: error };
        const row = { source: source.id, gameId, day, attemptedAt: now.toISOString(), status, error, dataCreatedAt, ...latestAttempt };
        const previous = tx.select().from(priceFetch).where(and(eq(priceFetch.source, source.id), eq(priceFetch.gameId, gameId), eq(priceFetch.day, day))).get();
        // A failed retry cannot invalidate a successfully imported day or its metadata.
        if (status === 'error' && previous?.status === 'ok') {
          tx.update(priceFetch).set(latestAttempt).where(and(eq(priceFetch.source, source.id), eq(priceFetch.gameId, gameId), eq(priceFetch.day, day))).run();
          return;
        }
        tx.insert(priceFetch).values(row).onConflictDoUpdate({ target: [priceFetch.source, priceFetch.gameId, priceFetch.day], set: row }).run();
      });
      results[source.id] = { status, stored, dataCreatedAt, error, ...(unchanged && { unchanged: true }), ...(source.exclusivePriceKeys && { ambiguous: ambiguousPriceKeys(db, gameId, source.id) }) };
    }
  } finally { file?.close(); }
  // Produktcache der Bildquellen im selben Lauf und Budget (Spec Bilder B1d (2)); ändert keine Preise.
  const productImages = await refreshProductImages(db, game, { signal, version: opts.version ?? '0.1.0', now, fetchImpl: opts.fetchImpl });
  const finished = finishPriceMigration(db, { now });
  return { gameId, day, sources: results, migration, quarantined, pricesMigrated: finished.global, ...(Object.keys(productImages).length && { productImages }) };
}
