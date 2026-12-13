import { setTimeout as sleep } from 'node:timers/promises';

/** Grenzen beim Laden eines Bildes (Spec Bilder B2); Tests setzen kleinere Werte. */
export const IMAGE_LIMITS = { bytes: 3 * 1024 * 1024, timeoutMs: 10_000, redirects: 3, concurrency: 4, queue: 200 };
export type ImageType = 'webp' | 'jpeg' | 'png';
export const IMAGE_MEDIA: Record<ImageType, string> = { webp: 'image/webp', jpeg: 'image/jpeg', png: 'image/png' };
export class ImageDownloadError extends Error {
  constructor(public readonly code: string, public readonly status?: number) { super(code); }
}
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

/** Typ aus den ersten Bytes, nie aus dem Header der Quelle. */
export function sniffImage(bytes: Uint8Array): ImageType | null {
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  if (bytes.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'webp';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  if (bytes.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => bytes[i] === b)) return 'png';
  return null;
}

const loopback = (host: string) => host === 'localhost' || host === '[::1]' || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);
/** Nur Hosts des Moduls, nur `https` (`http` nur auf Loopback für lokale Testserver, wie `CATALOG_URL`). */
export function allowedImageUrl(url: URL, hosts: readonly string[]): boolean {
  if (url.username || url.password || !hosts.includes(url.hostname)) return false;
  return url.protocol === 'https:' || (url.protocol === 'http:' && loopback(url.hostname));
}

/**
 * Lädt ein Bild: nur erlaubte Hosts, Weiterleitung nur auf erlaubte Hosts, Zeitlimit, Größengrenze, Typ nach den ersten Bytes.
 * Wirft `ImageDownloadError` (`HOST`, `REDIRECT`, `TIMEOUT`, `NETWORK`, `HTTP`, `TOO_LARGE`, `TYPE`); speichert nichts.
 */
export async function downloadImage(input: string, opts: { hosts: readonly string[]; headers?: Record<string, string>; userAgent: string; signal?: AbortSignal; limits?: Partial<typeof IMAGE_LIMITS>; fetchImpl?: typeof fetch }): Promise<{ bytes: Buffer; type: ImageType }> {
  const limits = { ...IMAGE_LIMITS, ...opts.limits }; const doFetch = opts.fetchImpl ?? fetch;
  const timeout = AbortSignal.timeout(limits.timeoutMs);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
  let url: URL;
  try { url = new URL(input); } catch { throw new ImageDownloadError('HOST'); }
  for (let hop = 0; ; hop++) {
    if (!allowedImageUrl(url, opts.hosts)) throw new ImageDownloadError(hop ? 'REDIRECT' : 'HOST');
    let res: Response;
    try { res = await doFetch(url, { redirect: 'manual', credentials: 'omit', headers: { 'user-agent': opts.userAgent, accept: 'image/webp,image/jpeg,image/png', ...opts.headers }, signal }); }
    catch { opts.signal?.throwIfAborted(); throw new ImageDownloadError(timeout.aborted ? 'TIMEOUT' : 'NETWORK'); }
    if (REDIRECTS.has(res.status)) {
      await res.body?.cancel(); const location = res.headers.get('location');
      if (!location || hop >= limits.redirects) throw new ImageDownloadError('REDIRECT');
      try { url = new URL(location, url); } catch { throw new ImageDownloadError('REDIRECT'); }
      // Ein Token gilt nur für den Ursprung, an den es gerichtet war.
      if (opts.headers && url.origin !== new URL(input).origin) throw new ImageDownloadError('REDIRECT');
      continue;
    }
    if (res.status !== 200) { await res.body?.cancel(); throw new ImageDownloadError('HTTP', res.status); }
    if (Number(res.headers.get('content-length') ?? 0) > limits.bytes) { await res.body?.cancel(); throw new ImageDownloadError('TOO_LARGE'); }
    const chunks: Uint8Array[] = []; let size = 0;
    try {
      for await (const chunk of res.body ?? []) {
        size += chunk.byteLength;
        if (size > limits.bytes) { throw new ImageDownloadError('TOO_LARGE'); }
        chunks.push(chunk);
      }
    } catch (error) {
      if (error instanceof ImageDownloadError) { await res.body?.cancel().catch(() => undefined); throw error; }
      opts.signal?.throwIfAborted(); throw new ImageDownloadError(timeout.aborted ? 'TIMEOUT' : 'NETWORK');
    }
    const bytes = Buffer.concat(chunks); const type = sniffImage(bytes);
    if (!type) throw new ImageDownloadError('TYPE');
    return { bytes, type };
  }
}

/** Abruf ohne Start, weil `skip` beim Zug galt (Spiegel ruht, Spec Karten §2); belegt keinen Abstand. */
export class LimiterSkipped extends Error { constructor() { super('SKIPPED'); } }
/**
 * Je Quelle höchstens `concurrency` gleichzeitige Abrufe und `minIntervalMs` zwischen zwei Starts (Spec Bilder B2). `skip` wird geprüft,
 * sobald ein Wartender dran ist, und nach dem Abstand noch einmal: Gilt es, endet der Aufruf mit `LimiterSkipped`, ohne Abstand zu belegen.
 * Warten schon `maxQueue`, endet ein weiterer Aufruf sofort ebenso (Security-Check TCG-5: sonst wüchse die Schlange je Quelle unbegrenzt).
 */
export function createSourceLimiter(concurrency = IMAGE_LIMITS.concurrency, maxQueue = IMAGE_LIMITS.queue) {
  const state = new Map<string, { active: number; next: number; queue: (() => void)[] }>();
  return async function run<T>(source: string, minIntervalMs: number, work: () => Promise<T>, skip?: () => boolean): Promise<T> {
    const s = state.get(source) ?? { active: 0, next: 0, queue: [] }; state.set(source, s);
    // Ein frei werdender Platz geht direkt an den nächsten Wartenden, damit nie mehr als `concurrency` laufen.
    if (s.active >= concurrency) { if (s.queue.length >= maxQueue) throw new LimiterSkipped(); await new Promise<void>(resolve => s.queue.push(resolve)); } else s.active++;
    try {
      if (skip?.()) throw new LimiterSkipped();
      const wait = s.next - Date.now(); s.next = Math.max(Date.now(), s.next) + minIntervalMs;
      if (wait > 0) await sleep(wait);
      if (skip?.()) throw new LimiterSkipped();
      return await work();
    } finally { const next = s.queue.shift(); if (next) next(); else s.active--; }
  };
}
