import { createWriteStream } from 'node:fs';
import { mkdir, readdir, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createHash } from 'node:crypto';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import { z } from 'zod';
import { compareVersion, verifySignature, versionSchema } from './package-format';
import { currentPackageDir, downloadedPackagesDir } from './package-import';
import { METADATA_LIMITS, packageError, parseSums, verifyPackage } from './package-verify';
import { assertCatalogPaths, removeCatalogDir } from './package-paths';

/** Grenzen des Downloads (Plan M6 R1.2, Entscheid Orchestrator); Tests setzen kleinere Werte. */
export const DOWNLOAD_LIMITS = {
  latest: 4 * 1024, sums: METADATA_LIMITS.sums, sig: METADATA_LIMITS.sig, json: METADATA_LIMITS.json,
  file: 512 * 1024 * 1024, total: 1024 * 1024 * 1024, responseMs: 30_000, runMs: 30 * 60_000, redirects: 3,
};
export type DownloadLimits = typeof DOWNLOAD_LIMITS;
export type DownloadResult = { status: 'downloaded'; version: string } | { status: 'current'; version: string | null };
/** Halbe Downloads liegen in `DATA_DIR/catalog/incoming/<version>/` und werden zu Beginn und am Ende jedes Laufs gelöscht. */
export function incomingPackagesDir(dataDir: string): string { return join(dataDir, 'catalog', 'incoming'); }
// Der Wegweiser ist nicht signiert; er darf nur auf eine Version zeigen, die Echtheit sichert die Signatur über SHA256SUMS.
const latestSchema = z.object({ format: z.literal(1), version: versionSchema });
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
function coded(code: string, message: string) { return Object.assign(new Error(message), { code }); }
const hasCode = (error: unknown) => typeof (error as { code?: unknown })?.code === 'string';

/**
 * Holt das neueste signierte Paket von `<url>/latest.json` nach `DATA_DIR/catalog/packages/<version>/` (Plan M6 R1.2).
 * Signatur vor den Nutzdaten, Dateien gestreamt und gehasht, volle Prüfung vor dem atomaren `rename`. Fehler werfen mit
 * `code` und ändern nichts außer dem Aufräumen von `incoming`; das Image-Paket wird nie angefasst. Ein Symlink unter
 * `DATA_DIR/catalog/` bricht vor jeder Änderung ab (`PATH_UNSAFE`).
 * `keep`: zuletzt importierte Versionen; sie bleiben beim Aufräumen liegen. `floor`: höchste je eingelesene Version
 * (`packageFloor`); ältere nimmt der Download nie an, dieselbe lädt er nach Verlust des Ordners erneut.
 */
export async function downloadPackage(opts: { url: string; dataDir: string; imageDir: string; keysDir: string; appVersion: string; signal: AbortSignal; keep?: readonly string[]; floor?: string | null; limits?: Partial<DownloadLimits> }): Promise<DownloadResult> {
  await assertCatalogPaths(opts.dataDir);
  const limits = { ...DOWNLOAD_LIMITS, ...opts.limits };
  const deadline = new AbortController(); const runTimer = setTimeout(() => deadline.abort(), limits.runMs);
  const signal = AbortSignal.any([opts.signal, deadline.signal]);
  const base = new URL(opts.url); const incoming = incomingPackagesDir(opts.dataDir); const packages = downloadedPackagesDir(opts.dataDir);
  const headers = { 'user-agent': `Packbinder/${opts.appVersion}` };

  async function request(url: URL): Promise<Response> {
    let current = url;
    for (let hop = 0; ; hop++) {
      const response = new AbortController(); const timer = setTimeout(() => response.abort(), limits.responseMs);
      let res: Response;
      try { res = await fetch(current, { redirect: 'manual', credentials: 'omit', headers, signal: AbortSignal.any([signal, response.signal]) }); }
      catch (error) {
        signal.throwIfAborted();
        throw response.signal.aborted ? coded('TIMEOUT', `keine Antwort in ${limits.responseMs} ms: ${current.pathname}`) : coded('NETWORK', `${current.pathname}: ${(error as Error).cause ?? (error as Error).message}`);
      } finally { clearTimeout(timer); }
      if (REDIRECTS.has(res.status)) {
        await res.body?.cancel(); const location = res.headers.get('location');
        const next = location ? new URL(location, current) : null;
        if (!next || next.origin !== base.origin) throw coded('REDIRECT_FORBIDDEN', `Weiterleitung auf einen anderen Ursprung: ${current.pathname}`);
        if (hop >= limits.redirects) throw coded('REDIRECT_LIMIT', `mehr als ${limits.redirects} Weiterleitungen: ${url.pathname}`);
        current = next; continue;
      }
      if (res.status !== 200) { await res.body?.cancel(); throw coded(`HTTP_${res.status}`, `HTTP ${res.status}: ${current.pathname}`); }
      return res;
    }
  }
  function tooLarge(res: Response, max: number, name: string) {
    const length = Number(res.headers.get('content-length') ?? 0);
    return length > max ? coded('TOO_LARGE', `${name}: größer als ${max} Bytes`) : null;
  }
  async function readSmall(res: Response, max: number, name: string): Promise<Buffer> {
    const early = tooLarge(res, max, name); if (early) { await res.body?.cancel(); throw early; }
    const chunks: Uint8Array[] = []; let size = 0;
    try {
      for await (const chunk of res.body ?? []) { size += chunk.byteLength; if (size > max) throw coded('TOO_LARGE', `${name}: größer als ${max} Bytes`); chunks.push(chunk); }
    } catch (error) { signal.throwIfAborted(); throw hasCode(error) ? error : coded('NETWORK', `${name}: ${(error as Error).message}`); }
    return Buffer.concat(chunks);
  }
  async function saveFile(res: Response, target: string, expected: string, max: number, name: string): Promise<number> {
    const early = tooLarge(res, max, name); if (early) { await res.body?.cancel(); throw early; }
    const hash = createHash('sha256'); let size = 0;
    const count = new Transform({ transform(chunk: Buffer, _encoding, done) {
      size += chunk.length; if (size > max) { done(coded('TOO_LARGE', `${name}: größer als ${max} Bytes`)); return; }
      hash.update(chunk); done(null, chunk);
    } });
    try { await pipeline(Readable.fromWeb(res.body as NodeReadableStream<Uint8Array>), count, createWriteStream(target, { flags: 'wx' }), { signal }); }
    catch (error) { signal.throwIfAborted(); throw hasCode(error) ? error : coded('NETWORK', `${name}: ${(error as Error).message}`); }
    if (hash.digest('hex') !== expected) throw coded('CHECKSUM_INVALID', `${name}: falscher Hash`);
    return size;
  }

  try {
    await removeCatalogDir(incoming, opts.imageDir);
    const present = await currentPackageDir({ imageDir: opts.imageDir, dataDir: opts.dataDir, keysDir: opts.keysDir, signal, floor: opts.floor });
    const pointer = await readSmall(await request(new URL('latest.json', base)), limits.latest, 'latest.json');
    let version: string;
    try { version = latestSchema.parse(JSON.parse(pointer.toString('utf8'))).version; } catch { throw coded('LATEST_INVALID', 'latest.json ungültig'); }
    // Vorhanden ist nur ein vollständiges Paket ab der Grenze; fehlt es, holt der Lauf die eingelesene Version erneut.
    if (present && compareVersion(version, present.version) <= 0) return { status: 'current', version: present.version };
    if (opts.floor && compareVersion(version, opts.floor) < 0) throw coded('PACKAGE_OLDER', `latest.json zeigt auf ${version}, eingelesen ist schon ${opts.floor}`);

    const remote = new URL(`${version}/`, base);
    const sums = await readSmall(await request(new URL('SHA256SUMS', remote)), limits.sums, 'SHA256SUMS');
    const sig = await readSmall(await request(new URL('SHA256SUMS.sig', remote)), limits.sig, 'SHA256SUMS.sig');
    if (!await verifySignature(sums, sig, opts.keysDir)) packageError('SIGNATURE_INVALID');
    const hashes = parseSums(sums);
    const target = join(incoming, version); await mkdir(target, { recursive: true });
    await writeFile(join(target, 'SHA256SUMS'), sums); await writeFile(join(target, 'SHA256SUMS.sig'), sig);
    let total = sums.length + sig.length;
    for (const [file, hash] of hashes) {
      signal.throwIfAborted();
      const max = Math.min(file === 'manifest.json' || file === 'index.json' ? limits.json : limits.file, limits.total - total);
      if (max < 0) throw coded('TOO_LARGE', `Paket größer als ${limits.total} Bytes`);
      const path = join(target, file); await mkdir(dirname(path), { recursive: true });
      total += await saveFile(await request(new URL(file, remote)), path, hash, max, file);
    }
    let checked: Awaited<ReturnType<typeof verifyPackage>>;
    try { checked = await verifyPackage(target, opts.keysDir, signal); }
    catch (error) { signal.throwIfAborted(); throw hasCode(error) ? error : coded('PACKAGE_INVALID', (error as Error).message); }
    try { if (checked.manifest.version !== version) throw coded('VERSION_MISMATCH', `Manifest ${checked.manifest.version} statt ${version}`); }
    finally { await checked.cleanup(); }

    await mkdir(packages, { recursive: true });
    await removeCatalogDir(join(packages, version), opts.imageDir);
    await rename(target, join(packages, version));
    // Behalten: die neue Version, die zuletzt importierten und das Image-Paket; übrige Versionsordner gehen, fremde Einträge bleiben.
    for (const name of await readdir(packages)) {
      if (versionSchema.safeParse(name).success && name !== version && !opts.keep?.includes(name)) await removeCatalogDir(join(packages, name), opts.imageDir);
    }
    return { status: 'downloaded', version };
  } catch (error) {
    opts.signal.throwIfAborted();
    if (deadline.signal.aborted) throw coded('TIMEOUT', `Download länger als ${limits.runMs} ms`);
    throw error;
  } finally {
    clearTimeout(runTimer);
    await removeCatalogDir(incoming, opts.imageDir);
  }
}
