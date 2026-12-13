import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleepFor } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { and, asc, eq, gt } from 'drizzle-orm';
import { loadConfig } from '../config';
import { closeDatabase, openDatabase, type Db } from '../db/client';
import { acquireInstanceLock, InstanceLockedError } from '../db/lock';
import { pendingMigrations } from '../db/migrate';
import { catalogGame, catalogItem } from '../db/schema/catalog';
import type { ImageSize } from '../modules/source-module';
import { IMAGE_SIZES, imageCandidates, ITEM_COLUMNS, loadCandidate } from './catalog';
import { ImageDownloadError, type ImageType } from './download';
import { imagesEnabled } from './settings';

// `pnpm images:prefetch --game <spiel> [--size small|large]` bzw. im Image `node dist/images/prefetch.mjs` (Spec Bilder B2, B6):
// kein Knopf in der Oberfläche. Nur bei gestoppter App unter `packbinder.lock`, nur bei Bilder an. Ein Bild je Anfrage, nacheinander,
// mindestens 1 s Pause; bei `429` oder `5xx` wachsender Abstand. Abbrechen (SIGINT/SIGTERM) und erneut starten setzt fort, denn
// vorhandene Bilder werden übersprungen. Die Ausgabe nennt nur Anzahlen und Größe.
export type PrefetchResult = { code: number; output: Record<string, unknown> };
const USAGE = 'images:prefetch --game <spiel> [--size small|large]';
export const PREFETCH = { pauseMs: 1000, backoffMs: 2000, maxBackoffMs: 5 * 60_000, retries: 5, page: 500 };

export async function runImagePrefetch(argv: string[], env: Record<string, string | undefined>, opts: { signal?: AbortSignal; sleep?: (ms: number, signal?: AbortSignal) => Promise<void>; timing?: Partial<typeof PREFETCH> } = {}): Promise<PrefetchResult> {
  let args;
  try { args = parseArgs({ args: argv, options: { game: { type: 'string' }, size: { type: 'string' } }, strict: true }).values; } catch { args = {}; }
  const size = (args.size ?? 'small') as ImageSize;
  if (!args.game || !(IMAGE_SIZES as readonly string[]).includes(size)) return { code: 1, output: { status: 'usage', usage: USAGE } };
  const timing = { ...PREFETCH, ...opts.timing };
  const sleep = opts.sleep ?? ((ms: number, signal?: AbortSignal) => sleepFor(ms, undefined, { signal }).catch(() => undefined));
  const config = loadConfig(env);
  if (!existsSync(join(config.dataDir, 'packbinder.sqlite'))) return { code: 1, output: { status: 'no-database' } };
  let lock;
  try { lock = await acquireInstanceLock(config.dataDir); }
  catch (error) { if (error instanceof InstanceLockedError) return { code: 2, output: { status: 'app-running' } }; throw error; }
  let db: Db | undefined;
  const counts = { items: 0, loaded: 0, stored: 0, failed: 0, none: 0, bytes: 0 };
  try {
    db = await openDatabase(config.dataDir);
    const pending = pendingMigrations(db, { migrationsDir: config.migrationsDir });
    if (pending.length) return { code: 1, output: { status: 'schema-outdated', pending } };
    if (!imagesEnabled(db)) return { code: 1, output: { status: 'images-off' } };
    if (!db.select().from(catalogGame).where(and(eq(catalogGame.id, args.game), eq(catalogGame.enabled, true))).get()) return { code: 1, output: { status: 'game-off' } };
    let last = 0; let fetched = 0;
    // Ein Bild je Anfrage mit Pause; bei 429/5xx wachsender Abstand, danach zählt das Bild als Fehlschlag.
    const pace = async (work: () => Promise<{ bytes: Buffer; type: ImageType }>) => {
      for (let attempt = 0; ; attempt++) {
        const wait = last + timing.pauseMs - Date.now(); if (wait > 0) await sleep(wait, opts.signal);
        opts.signal?.throwIfAborted();
        // Die Pause zählt ab dem Ende der vorigen Anfrage.
        try { return await work(); }
        catch (error) {
          const status = error instanceof ImageDownloadError ? error.status ?? 0 : 0;
          if (attempt >= timing.retries || !(status === 429 || status >= 500)) throw error;
          await sleep(Math.min(timing.maxBackoffMs, timing.backoffMs * 2 ** attempt), opts.signal);
        } finally { last = Date.now(); fetched++; }
      }
    };
    let after = '';
    for (;;) {
      const page = db.select(ITEM_COLUMNS).from(catalogItem)
        .where(and(eq(catalogItem.gameId, args.game), eq(catalogItem.status, 'active'), gt(catalogItem.id, after))).orderBy(asc(catalogItem.id)).limit(timing.page).all();
      if (!page.length) break;
      for (const item of page) {
        if (opts.signal?.aborted) return { code: 130, output: { status: 'aborted', ...counts } };
        after = item.id; counts.items++;
        const candidates = imageCandidates(db, item, size, undefined, config);
        if (!candidates.length) { counts.none++; continue; }
        let result;
        for (const candidate of candidates) {
          const before = fetched;
          try { result = await loadCandidate(candidate, { config, signal: opts.signal, pace }); }
          catch (error) { if (opts.signal?.aborted) return { code: 130, output: { status: 'aborted', ...counts } }; throw error; }
          if (result.status === 'ok') { if (fetched !== before) { counts.loaded++; counts.bytes += result.bytes.length; } else counts.stored++; break; }
          if (result.reason === 'low-space') return { code: 1, output: { status: 'low-space', ...counts } };
        }
        if (result?.status !== 'ok') counts.failed++;
      }
    }
    return { code: 0, output: { status: 'done', ...counts } };
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    return { code: 1, output: { status: 'error', error: typeof code === 'string' ? code : error instanceof Error ? error.name : 'ERROR', ...counts } };
  } finally {
    try { if (db) await closeDatabase(db); }
    finally { await lock.release(); }
  }
}
