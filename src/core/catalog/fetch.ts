import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import type { SourceSpec } from '../sources';
export class SourceNotAllowedError extends Error {
  readonly code = 'SOURCE_NOT_ALLOWED';
  constructor(sourceId: string, url: string) { super(`${sourceId}: Quelle oder URL nicht erlaubt: ${url}`); }
}
export class SourceFetchError extends Error {
  readonly code = 'SOURCE_FETCH';
  consecutiveFailures = 0;
  get retryable() { return this.status === null || this.status === 429 || this.status >= 500 && this.status <= 599; }
  constructor(public readonly sourceId: string, public readonly url: string, public readonly status: number | null, reason = '') {
    super(`${sourceId}: ${url}: ${status ?? 'Netzfehler'} ${reason}`);
  }
}
// Catalog sources may contain unlicensed imagery and vendor pricing. Never persist or pass those fields; only the image reference
// fields a source module names (`images.fields`, Spec Bilder B1) stay, prices never.
function catalogOnly(value: unknown, keep: ReadonlySet<string>): unknown {
  if (Array.isArray(value)) return value.map(v => catalogOnly(v, keep));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([k]) => keep.has(k) || !/^(image|images|logo|symbol|pricing|price|prices|card_prices|set_price|cardmarket_price)$/i.test(k)).map(([k, v]) => [k, catalogOnly(v, keep)]));
  return value;
}
// `fields`: the kept image fields at write time. A cache written with other fields (before Spec Bilder: none) is stale, so a 304
// cannot return data without the references.
type Cache = { etag: string | null; modified: string | null; fields?: string[]; data: unknown };
export function createSourceFetcher(opts: {
  sources: readonly SourceSpec[]; cacheDir: string; version: string; signal: AbortSignal; fetchImpl?: typeof fetch;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>; now?: () => number; retryDelaysMs?: readonly number[];
}) {
  const fetchImpl = opts.fetchImpl ?? fetch; const now = opts.now ?? Date.now;
  const sleep = opts.sleep ?? (async (ms, signal) => { await setTimeout(ms, undefined, { signal }); });
  const retryDelays = opts.retryDelaysMs ?? [2000, 10_000, 30_000, 90_000];
  const failures = new Map<string, number>();
  const last = new Map<string, number>(); const queues = new Map<string, Promise<unknown>>();
  async function request(sourceId: string, url: string, optional404 = false): Promise<unknown | null> {
    const source = opts.sources.find(s => s.id === sourceId);
    function checkUrl(value: string) {
      let parsed: URL;
      try { parsed = new URL(value); } catch { throw new SourceNotAllowedError(sourceId, value); }
      if (!source || parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port && parsed.port !== '443' || !source.hosts.includes(parsed.hostname)) throw new SourceNotAllowedError(sourceId, value);
    }
    checkUrl(url);
    if (!source) throw new SourceNotAllowedError(sourceId, url);
    const fields = [...source.images?.fields ?? []].sort(); const keep = new Set(fields);
    // Source IDs are not filesystem path components supplied by the remote server.
    const folder = join(opts.cacheDir, encodeURIComponent(sourceId));
    const file = join(folder, `${createHash('sha256').update(url).digest('hex')}.json`);
    let cached: Cache | undefined;
    try { cached = JSON.parse(await readFile(file, 'utf8')) as Cache; } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT' && !(e instanceof SyntaxError)) throw e; }
    if (cached && (cached.fields ?? []).join('\n') !== fields.join('\n')) cached = undefined;
    for (let attempt = 0, redirects = 0, requestUrl = url; attempt <= retryDelays.length;) {
      const failure = (status: number | null, reason = '') => new SourceFetchError(sourceId, requestUrl, status,
        [reason, redirects ? `(nach Weiterleitung von ${url})` : ''].filter(Boolean).join(' '));
      async function retry(response?: Response) {
        if (attempt >= retryDelays.length) return false;
        let delay = retryDelays[attempt++];
        const header = response?.headers.get('retry-after')?.trim();
        if (header) {
          const advised = /^\d+$/.test(header) ? Number(header) * 1000 : Number.isNaN(Number(header)) ? Date.parse(header) - now() : NaN;
          if (!Number.isNaN(advised)) delay = Math.max(0, Math.min(300_000, advised));
        }
        await sleep(delay, opts.signal); return true;
      }
      opts.signal.throwIfAborted();
      const previous = last.get(sourceId);
      if (previous !== undefined) { const delay = previous + source.minIntervalMs - now(); if (delay > 0) await sleep(delay, opts.signal); }
      opts.signal.throwIfAborted(); last.set(sourceId, now());
      const signal = AbortSignal.any([opts.signal, AbortSignal.timeout(60_000)]);
      const headers = new Headers({ 'User-Agent': `Packbinder/${opts.version} (+https://github.com/frankfurth/packbinder)`, Accept: 'application/json' });
      if (cached?.etag) headers.set('If-None-Match', cached.etag);
      if (cached?.modified) headers.set('If-Modified-Since', cached.modified);
      let response: Response;
      try { response = await fetchImpl(requestUrl, { headers, signal, redirect: 'manual' }); }
      catch (e) {
        opts.signal.throwIfAborted();
        if (await retry()) continue;
        throw failure(null, e instanceof Error ? e.message : 'Abruf fehlgeschlagen');
      }
      if ([301, 302, 307, 308].includes(response.status)) {
        await response.body?.cancel();
        const location = response.headers.get('location');
        if (!location) throw failure(response.status, 'Weiterleitung ohne Location');
        let target: URL;
        try { target = new URL(location, requestUrl); } catch { throw new SourceNotAllowedError(sourceId, location); }
        checkUrl(target.href);
        if (redirects === 3) throw failure(response.status, 'Höchstens 3 Weiterleitungen erlaubt');
        redirects++; requestUrl = target.href; continue;
      }
      if (response.status === 304 && cached) { await response.body?.cancel(); return catalogOnly(cached.data, keep); }
      if (response.status === 404 && optional404) { await response.body?.cancel(); return null; }
      if (!response.ok) {
        await response.body?.cancel();
        if ((response.status >= 500 && response.status <= 599 || response.status === 429) && await retry(response)) continue;
        throw failure(response.status);
      }
      const max = 512 * 1024 * 1024;
      if (Number(response.headers.get('content-length')) > max) { await response.body?.cancel(); throw failure(response.status, '> 512 MB'); }
      let data: unknown;
      const reader = response.body?.getReader(); const chunks: Uint8Array[] = []; let size = 0;
      try {
        if (reader) {
          const abort = () => { void reader.cancel(signal.reason); };
          signal.addEventListener('abort', abort, { once: true });
          try {
            for (;;) {
              signal.throwIfAborted(); const part = await reader.read(); signal.throwIfAborted(); if (part.done) break;
              size += part.value.byteLength;
              if (size > max) throw failure(response.status, '> 512 MB');
              chunks.push(part.value);
            }
          } finally { signal.removeEventListener('abort', abort); reader.releaseLock(); }
        }
        data = catalogOnly(JSON.parse(Buffer.concat(chunks).toString('utf8')), keep);
      } catch (e) {
        opts.signal.throwIfAborted();
        await response.body?.cancel().catch(() => {});
        if (e instanceof SourceFetchError) throw e;
        if (!(e instanceof SyntaxError) && await retry()) continue;
        throw failure(e instanceof SyntaxError ? response.status : null, e instanceof SyntaxError ? 'kein JSON' : 'Lesefehler / Zeitüberschreitung');
      }
      opts.signal.throwIfAborted();
      await mkdir(folder, { recursive: true });
      const temp = `${file}.${randomUUID()}.tmp`;
      try {
        await writeFile(temp, JSON.stringify({ etag: response.headers.get('etag'), modified: response.headers.get('last-modified'), ...(fields.length ? { fields } : {}), data }));
        opts.signal.throwIfAborted(); await rename(temp, file);
      } finally { await unlink(temp).catch(e => { if (e.code !== 'ENOENT') throw e; }); }
      return data;
    }
    throw new SourceFetchError(sourceId, url, null);
  }
  return { fetchJson(sourceId: string, url: string, options?: { optional404?: boolean }): Promise<unknown | null> {
    const pending = (queues.get(sourceId) ?? Promise.resolve()).catch(() => {}).then(async () => {
      try { const value = await request(sourceId, url, options?.optional404); failures.delete(sourceId); return value; }
      catch (error) {
        if (error instanceof SourceFetchError && error.retryable) {
          error.consecutiveFailures = (failures.get(sourceId) ?? 0) + 1; failures.set(sourceId, error.consecutiveFailures);
        }
        throw error;
      }
    });
    queues.set(sourceId, pending); return pending;
  } };
}
