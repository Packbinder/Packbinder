import { createReadStream, createWriteStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { setTimeout } from 'node:timers/promises';
import type { PriceGuideContext, SourceModule } from '../modules/source-module';
import { SourceFetchError, SourceNotAllowedError } from '../catalog/fetch';
import type { RequestBudget } from './source-requests';

// One top-level array, bounded per record and metadata. Never materialize the whole guide.
export async function* readJsonArray(file: string, key: string, metadata: Record<string, unknown>, highWaterMark = 64 * 1024): AsyncIterable<unknown> {
  const input = createReadStream(file, { encoding: 'utf8', highWaterMark });
  let prefix = ''; let suffix = ''; let record = ''; let started = false; let ended = false;
  let depth = 0; let quoted = false; let escaped = false; let expectingValue = true; let hadValue = false;
  try {
    for await (const chunk of input) {
      let text = String(chunk);
      if (!started) {
        prefix += text;
        const match = new RegExp(`"${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"\\s*:\\s*\\[`).exec(prefix);
        if (!match) { if (prefix.length > 65536) throw Error('Preis-Guide: Kopf zu groß oder Liste fehlt'); continue; }
        const end = match.index + match[0].length; text = prefix.slice(end); prefix = prefix.slice(0, end); started = true;
      }
      for (const char of text) {
        if (ended) { suffix += char; if (suffix.length > 65536) throw Error('Preis-Guide: Metadaten zu groß'); continue; }
        if (depth === 0) {
          if (/\s/.test(char)) continue;
          if (char === ']' && (!expectingValue || !hadValue)) { ended = true; continue; }
          if (char === ',' && !expectingValue) { expectingValue = true; continue; }
          if (char !== '{' || !expectingValue) throw Error('Preis-Guide: ungültige Liste');
          depth = 1; record = '{'; quoted = false; continue;
        }
        record += char;
        if (record.length > 1024 * 1024) throw Error('Preis-Guide: Datensatz zu groß');
        if (quoted) { if (escaped) escaped = false; else if (char === '\\') escaped = true; else if (char === '"') quoted = false; }
        else if (char === '"') quoted = true;
        else if (char === '{' || char === '[') depth++;
        else if (char === '}' || char === ']') depth--;
        if (depth === 0) { yield JSON.parse(record); record = ''; expectingValue = false; hadValue = true; }
      }
    }
    if (!started || !ended || depth) throw Error('Preis-Guide: unvollständiges JSON');
    const header = JSON.parse(prefix + ']' + suffix); delete header[key]; Object.assign(metadata, header);
  } finally { input.destroy(); }
}
// Gemeinsamer Abstand je Quelle mit Mehrfachabruf, über Läufe und Spiele eines Prozesses (Spec Preise §7.2).
const lastRequest = new Map<string, number>();
const MAX_JSON = 64 * 1024 * 1024; const MAX_TEXT = 64 * 1024;
export async function withGuideFile<T>(source: SourceModule, opts: { signal: AbortSignal; version: string; fetchImpl?: typeof fetch; budget?: RequestBudget }, consume: (ctx: PriceGuideContext) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'packbinder-prices-')); const file = join(dir, 'guide.json');
  let previous = 0; let read = false;
  function check(value: string) {
    const u = new URL(value);
    if (u.protocol !== 'https:' || u.username || u.password || u.port && u.port !== '443' || !source.hosts.includes(u.hostname)) throw new SourceNotAllowedError(source.id, value);
  }
  // Eine Anfrage samt höchstens drei Weiterleitungen; jede einzelne zählt ins Budget und hält den Mindestabstand ein.
  async function request(url: string, accept: string, timeoutMs: number): Promise<{ response: Response; signal: AbortSignal; target: string }> {
    check(url);
    for (let redirects = 0, target = url;;) {
      opts.signal.throwIfAborted();
      const shared = Boolean(source.requestBudget); const last = shared ? lastRequest.get(source.id) ?? 0 : previous;
      const delay = last + source.minIntervalMs - Date.now(); if (delay > 0) await setTimeout(delay, undefined, { signal: opts.signal });
      opts.budget?.take();
      previous = Date.now(); if (shared) lastRequest.set(source.id, previous);
      const signal = AbortSignal.any([opts.signal, AbortSignal.timeout(timeoutMs)]);
      const response = await (opts.fetchImpl ?? fetch)(target, { redirect: 'manual', signal, headers: { 'User-Agent': `Packbinder/${opts.version}`, Accept: accept } });
      if ([301, 302, 307, 308].includes(response.status)) {
        await response.body?.cancel(); const location = response.headers.get('location');
        if (!location || redirects++ === 3) throw new SourceFetchError(source.id, target, response.status, 'Weiterleitungsgrenze');
        target = new URL(location, target).href; check(target); continue;
      }
      if (!response.ok || !response.body) { await response.body?.cancel(); throw new SourceFetchError(source.id, target, response.status); }
      return { response, signal, target };
    }
  }
  async function readBounded(url: string, accept: string, max: number): Promise<string> {
    if (!source.requestBudget) throw Error(`${source.id}: Mehrfachabruf nur für Quellen mit requestBudget`);
    if (!opts.budget) throw Error(`${source.id}: Mehrfachabruf ohne Budget`);
    const { response, target } = await request(url, accept, 120_000);
    const chunks: Uint8Array[] = []; let size = 0;
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.length; if (size > max) { await response.body?.cancel().catch(() => undefined); throw new SourceFetchError(source.id, target, response.status, `Antwort > ${max} Byte`); }
      chunks.push(chunk);
    }
    return Buffer.concat(chunks).toString('utf8');
  }
  const ctx: PriceGuideContext = { signal: opts.signal, metadata: {}, async *readJsonArray(url, key) {
    if (read) throw Error('Preis-Guide darf nur einmal gelesen werden'); read = true;
    const { response, signal } = await request(url, 'application/json', 120_000);
    let size = 0;
    await pipeline(Readable.fromWeb(response.body as import('node:stream/web').ReadableStream<Uint8Array>), new Transform({ transform(chunk, _, cb) { size += chunk.length; cb(size > 512 * 1024 * 1024 ? Error('Preis-Guide > 512 MiB') : null, chunk); } }), createWriteStream(file), { signal });
    for await (const row of readJsonArray(file, key, ctx.metadata)) { opts.signal.throwIfAborted(); yield row; }
  },
  readText: url => readBounded(url, 'text/plain', MAX_TEXT),
  async readJson(url) {
    const text = await readBounded(url, 'application/json', MAX_JSON);
    try { return JSON.parse(text) as unknown; } catch { throw new SourceFetchError(source.id, url, 200, 'Ungültiges JSON'); }
  } };
  try { return await consume(ctx); } finally { await rm(dir, { recursive: true, force: true }); }
}
