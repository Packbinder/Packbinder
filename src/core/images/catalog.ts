import { createHash } from 'node:crypto';
import type { Db } from '../db/client';
import { getItem } from '../catalog/read';
import { and, eq, inArray } from 'drizzle-orm';
import { catalogItem, catalogPriceKey, catalogSet, catalogSharedPhoto, catalogSourceKey, sourceProduct } from '../db/schema/catalog';
import { normalizeSearch } from '../catalog/records';
import { sourceModules } from '../modules/sources';
import { sourceEnabled } from '../settings';
import type { ImageSize } from '../modules/source-module';
import { currentRuntime, getRuntime } from '../runtime';
import type { Config } from '../config';
import { createSourceLimiter, downloadImage, ImageDownloadError, LimiterSkipped, type ImageType } from './download';
import { imageSourceEnabled, imageSources, imagesEnabled, MIRROR_ID, type RegisteredImageSource } from './settings';
import { freeBytes, listImages, readImage, removeImage, removeImageDir, touchImage, writeImage } from './store';

export const IMAGE_SIZES = ['small', 'large'] as const satisfies readonly ImageSize[];
export const FAILURE_MS = 60 * 60_000;
type Item = Pick<typeof catalogItem.$inferSelect, 'id' | 'kind' | 'imageRef' | 'fieldOrigin' | 'gameId' | 'nameEn' | 'setId' | 'languages'>;
export const ITEM_COLUMNS = { id: catalogItem.id, kind: catalogItem.kind, imageRef: catalogItem.imageRef, fieldOrigin: catalogItem.fieldOrigin, gameId: catalogItem.gameId,
  nameEn: catalogItem.nameEn, setId: catalogItem.setId, languages: catalogItem.languages };
/** Name für die Zuordnung über den Produktcache: ohne Akzente, Satzzeichen und doppelte Leerzeichen. */
export function productNameKey(name: string): string { return normalizeSearch(name).replace(/[^\p{L}\p{N}]+/gu, ' ').trim(); }
/**
 * Eine Stufe der Rangfolge: Quelle mit Hosts und Abstand, dazu die URL des Bildes. `timeoutMs` und `pause`: kurze Frist und Pause der
 * Quelle nach mehreren Fehlschlägen in Folge (Spiegel bei Karten, Spec Karten §2).
 */
export type ImageCandidate = { source: { id: string; hosts: readonly string[]; minIntervalMs: number }; url: string; headers?: Record<string, string>; timeoutMs?: number; pause?: true };
/** Spiegel bei Karten (Spec Karten §2): Frist je Abruf; nach `failures` Fehlschlägen in Folge (ohne 404) ruht er `pauseMs` lang. */
export const MIRROR_CARD_TIMEOUT_MS = 2_000;
export const MIRROR_TRIP = { failures: 3, pauseMs: 60_000 };
export type CatalogImage = { status: 'ok'; bytes: Buffer; type: ImageType; etag: string; source: string } | { status: 'none'; reason: 'off' | 'not-found' | 'no-source' | 'failed' | 'low-space' };
const EXT: Record<ImageType, string> = { webp: 'webp', jpeg: 'jpg', png: 'png' };
const TYPES = Object.entries(EXT) as [ImageType, string][];

// Prozessweiter Zustand: Fehlschläge je URL (eine Stunde), laufende Downloads je URL, Abstand und Gleichzeitigkeit je Quelle, Größe
// des Bildcaches. Er liegt an `globalThis`: Next.js bündelt dieses Modul für API-Routen und SSR/Server Actions in getrennte Kopien.
// `trips`: Fehlschläge in Folge und Pause je Quelle mit `pause` (Spiegel bei Karten).
type State = { failures: Map<string, number>; inflight: Map<string, Promise<CatalogImage>>; limiter: ReturnType<typeof createSourceLimiter>; cacheBytes: Map<string, number>;
  trips: Map<string, { count: number; until: number }> };
const stateKey = Symbol.for('packbinder.images.catalog');
const processState = globalThis as typeof globalThis & { [stateKey]?: State };
const state = () => { const s = processState[stateKey] ??= { failures: new Map(), inflight: new Map(), limiter: createSourceLimiter(), cacheBytes: new Map(), trips: new Map() }; s.trips ??= new Map(); return s; };
/** Nur für Tests: Gedächtnis zurücksetzen. */
export function resetImageState(): void { state().limiter = createSourceLimiter(); const { failures, inflight, cacheBytes, trips } = state(); failures.clear(); inflight.clear(); cacheBytes.clear(); trips.clear(); }
const paused = (sourceId: string) => (state().trips.get(sourceId)?.until ?? 0) > Date.now();
/** Ergebnis eines Abrufs mit Pause: Erfolg und 404 (Bild fehlt) setzen die Folge zurück, jeder andere Fehlschlag zählt. */
function countTrip(sourceId: string, failed: boolean): void {
  const { trips } = state(); const trip = trips.get(sourceId) ?? { count: 0, until: 0 };
  if (!failed) { trip.count = 0; trips.set(sourceId, trip); return; }
  if (++trip.count >= MIRROR_TRIP.failures) { trip.count = 0; trip.until = Date.now() + MIRROR_TRIP.pauseMs; }
  trips.set(sourceId, trip);
}
/** Kennung der Stufe „freigegebenes Foto“ in der Nennung (keine Bildquelle, darum mit eigenem Text). */
export const SHARED_PHOTOS = 'shared';
const SHARED_ATTRIBUTION = { de: 'Bilder: Fotos der Nutzer', en: 'Images: user photos' };

/**
 * Sealed über den Produktcache einer Quelle (Spec Bilder B1d (2)): zuerst vorhandene Schlüssel der Quelle am Objekt, dann genau ein
 * Treffer über Spiel, normierten Namen und Set (Gruppe gleich Set-Name oder Set-Code); ohne Set gilt der Name im Spiel. Mehrdeutig
 * oder unbekannt: kein Verweis. Nur Produkte in den Marktsprachen der Quelle.
 */
function sealedRef(db: Db, item: Item, source: RegisteredImageSource): string | null {
  const markets = sourceModules().find(s => s.id === source.id)?.marketLanguages;
  if (markets && item.languages?.length && !item.languages.some(l => markets.includes(l))) return null;
  const cached = (ref: string) => db.select({ ref: sourceProduct.imageRef }).from(sourceProduct).where(and(eq(sourceProduct.source, source.id), eq(sourceProduct.gameId, item.gameId), eq(sourceProduct.externalId, ref))).get();
  const keys = [...db.select({ externalId: catalogPriceKey.externalId }).from(catalogPriceKey).where(and(eq(catalogPriceKey.itemId, item.id), eq(catalogPriceKey.source, source.id))).all(),
    ...db.select({ externalId: catalogSourceKey.externalId }).from(catalogSourceKey).where(and(eq(catalogSourceKey.itemId, item.id), eq(catalogSourceKey.source, source.id))).all()];
  for (const key of keys) { const ref = source.sealed!.refFromKey(key.externalId); if (ref && cached(ref)) return ref; }
  const named = and(eq(sourceProduct.source, source.id), eq(sourceProduct.gameId, item.gameId), eq(sourceProduct.nameKey, productNameKey(item.nameEn)));
  const set = item.setId ? db.select({ code: catalogSet.code, nameEn: catalogSet.nameEn }).from(catalogSet).where(eq(catalogSet.id, item.setId)).get() : undefined;
  // Gruppen des Sets unter den Gruppen dieses Namens (Namensvergleich normiert); die Set-Bedingung gilt dann in SQL.
  const groups = set && db.selectDistinct({ groupId: sourceProduct.groupId, groupName: sourceProduct.groupName, groupCode: sourceProduct.groupCode }).from(sourceProduct).where(named).all()
    .filter(g => (g.groupName && productNameKey(g.groupName) === productNameKey(set.nameEn)) || (g.groupCode && g.groupCode.toLowerCase() === set.code.toLowerCase())).map(g => g.groupId);
  if (groups && !groups.length) return null;
  // Zwei Zeilen genügen für „genau ein Treffer“.
  const rows = db.select({ imageRef: sourceProduct.imageRef }).from(sourceProduct).where(and(named, groups ? inArray(sourceProduct.groupId, groups) : undefined)).limit(2).all();
  return rows.length === 1 ? rows[0].imageRef : null;
}

/**
 * Bildstufen eines Objekts in Rangfolge; ohne Stufe hat das Objekt keine Bildadresse (Spec Bilder B2 „kein offener Proxy“). Karten: der
 * Spiegel zuerst (Spec Karten §2, kurze Frist und Pause), dann die Quelle des Verweises. Sealed: Quelle des Verweises, Quellen mit
 * Produktcache, zuletzt der Spiegel.
 */
export function imageCandidates(db: Db, item: Item, size: ImageSize, language?: string, config: Pick<Config, 'imageMirror'> | null = currentRuntime()?.config ?? null, allowMirror = true): ImageCandidate[] {
  const out: ImageCandidate[] = []; const sources = imageSources(config).filter(source => allowMirror || source.id !== MIRROR_ID);
  const push = (source: RegisteredImageSource, ref: string, lang?: string, extra?: Pick<ImageCandidate, 'headers' | 'timeoutMs' | 'pause'>) => {
    const url = source.url(ref, size, lang); if (url && !out.some(c => c.url === url)) out.push({ source, url, ...extra });
  };
  const mirror = sources.find(s => s.id === MIRROR_ID);
  const mirrorOn = !!mirror && !!config?.imageMirror && imageSourceEnabled(db, MIRROR_ID);
  const bearer = () => ({ authorization: `Bearer ${config!.imageMirror!.token}` });
  if (item.kind === 'card' && mirrorOn) push(mirror!, item.id, undefined, { headers: bearer(), timeoutMs: MIRROR_CARD_TIMEOUT_MS, pause: true });
  const origin = item.fieldOrigin.imageRef;
  const own = item.imageRef && origin ? sources.find(s => s.id === origin) : undefined;
  if (own && imageSourceEnabled(db, own.id)) for (const lang of language ? [language, undefined] : [undefined]) push(own, item.imageRef!, lang);
  if (item.kind === 'sealed') {
    // Rangfolge nach dem freigegebenen Foto (eigene Stufe): Quellen mit Produktcache in Reihenfolge der Registrierung, dann der Spiegel.
    for (const source of sources.filter(s => s.sealed && imageSourceEnabled(db, s.id) && sourceEnabled(db, s.id))) {
      const ref = sealedRef(db, item, source); if (ref) push(source, ref);
    }
    if (mirrorOn) push(mirror!, item.id, undefined, { headers: bearer() });
  }
  return out;
}

/** Freigegebenes Foto eines Objekts (Spec Bilder B1d (1)), erste Stufe der Rangfolge für Sealed. */
export function sharedPhoto(db: Db, itemId: string) {
  return db.select().from(catalogSharedPhoto).where(eq(catalogSharedPhoto.itemId, itemId)).get();
}

const hashOf = (url: string) => createHash('sha256').update(url).digest('hex');
// ETag aus den ausgelieferten Bytes: eine neue Fassung unter derselben Adresse ist kein 304 (Codeprüfung 02.11.2026).
const etagOf = (bytes: Uint8Array) => `"${createHash('sha256').update(bytes).digest('hex')}"`;
const baseOf = (sourceId: string, hash: string) => `catalog/${sourceId}/${hash.slice(0, 2)}/${hash}`;

/** Liegt das Bild schon im Speicher? Liefert Datei und ETag, merkt „zuletzt gezeigt“. */
async function cached(dataDir: string, candidate: ImageCandidate): Promise<CatalogImage | null> {
  const hash = hashOf(candidate.url); const base = baseOf(candidate.source.id, hash);
  for (const [type, ext] of TYPES) {
    const bytes = await readImage(dataDir, `${base}.${ext}`); if (!bytes) continue;
    await touchImage(dataDir, `${base}.${ext}`);
    return { status: 'ok', bytes, type, etag: etagOf(bytes), source: candidate.source.id };
  }
  return null;
}

/** Freiplatz unter `IMAGE_MIN_FREE_MB`: Downloads stoppen, bestehende Bilder bleiben (Spec Bilder B2). */
export async function imageSpaceLow(dataDir: string, minFreeMb: number): Promise<boolean> {
  return await freeBytes(dataDir) < minFreeMb * 1024 * 1024;
}

/** Mit gesetzter Grenze fallen die am längsten nicht gezeigten Bilder weg, bis der Speicher wieder darunter liegt. */
async function enforceLimit(dataDir: string, maxMb: number | null, added: number): Promise<void> {
  if (maxMb === null) return;
  const { cacheBytes } = state(); const max = maxMb * 1024 * 1024; let total = cacheBytes.get(dataDir);
  let files = total === undefined ? await listImages(dataDir, 'catalog') : null;
  total = total === undefined ? files!.reduce((sum, f) => sum + f.bytes, 0) : total + added;
  if (total > max) {
    files ??= await listImages(dataDir, 'catalog');
    total = files.reduce((sum, f) => sum + f.bytes, 0);
    for (const file of files.sort((a, b) => a.mtimeMs - b.mtimeMs)) {
      if (total <= max) break;
      await removeImage(dataDir, file.rel); total -= file.bytes;
    }
  }
  cacheBytes.set(dataDir, total);
}

/**
 * Holt ein Bild einer Stufe: aus dem Speicher oder einmal von der Quelle (gleichzeitige Anfragen laden einmal), dann atomar
 * gespeichert. Fehlschläge werden eine Stunde gemerkt; `PATH_UNSAFE` bricht ab.
 */
export type ImageStoreConfig = Pick<Config, 'dataDir' | 'imageMinFreeMb' | 'imageCacheMaxMb' | 'version'>;
export async function loadCandidate(candidate: ImageCandidate, opts: { config?: ImageStoreConfig; signal?: AbortSignal; pace?: (work: () => Promise<{ bytes: Buffer; type: ImageType }>) => Promise<{ bytes: Buffer; type: ImageType }> } = {}): Promise<CatalogImage> {
  const config = opts.config ?? getRuntime().config; const dataDir = config.dataDir;
  const hit = await cached(dataDir, candidate); if (hit) return hit;
  const hash = hashOf(candidate.url); const { failures, inflight, limiter } = state();
  if ((failures.get(hash) ?? 0) > Date.now()) return { status: 'none', reason: 'failed' };
  // Ruht die Quelle (Spiegel bei Karten), geht es ohne Anfrage zur nächsten Stufe; gemerkt wird dabei nichts.
  if (candidate.pause && paused(candidate.source.id)) return { status: 'none', reason: 'failed' };
  const running = inflight.get(hash); if (running) return running;
  const work = (async (): Promise<CatalogImage> => {
    if (await imageSpaceLow(dataDir, config.imageMinFreeMb)) return { status: 'none', reason: 'low-space' };
    const download = () => downloadImage(candidate.url, { hosts: candidate.source.hosts, headers: candidate.headers, userAgent: `Packbinder/${config.version}`, signal: opts.signal,
      ...(candidate.timeoutMs ? { limits: { timeoutMs: candidate.timeoutMs } } : {}) });
    // Wer schon in der Schlange stand, als die Quelle zu ruhen begann, fragt nicht mehr an und wartet keinen Abstand ab.
    const skip = candidate.pause ? () => paused(candidate.source.id) : undefined;
    let image: { bytes: Buffer; type: ImageType };
    try { image = opts.pace ? await opts.pace(download) : await limiter(candidate.source.id, candidate.source.minIntervalMs, download, skip); }
    catch (error) {
      if (error instanceof LimiterSkipped) return { status: 'none', reason: 'failed' };
      if (!(error instanceof ImageDownloadError)) throw error;
      if (candidate.pause) countTrip(candidate.source.id, !(error.code === 'HTTP' && error.status === 404));
      failures.set(hash, Date.now() + FAILURE_MS); return { status: 'none', reason: 'failed' };
    }
    if (candidate.pause) countTrip(candidate.source.id, false);
    await writeImage(dataDir, `${baseOf(candidate.source.id, hash)}.${EXT[image.type]}`, image.bytes);
    await enforceLimit(dataDir, config.imageCacheMaxMb, image.bytes.length);
    return { status: 'ok', bytes: image.bytes, type: image.type, etag: etagOf(image.bytes), source: candidate.source.id };
  })();
  inflight.set(hash, work);
  try { return await work; } finally { inflight.delete(hash); }
}

/** Liefert das Katalogbild eines Objekts in eingeschaltetem Spiel bei Bilder an; sonst `none` mit Grund (Spec Bilder B2). */
export async function catalogImage(itemId: string, size: ImageSize, opts: { language?: string; allowMirror?: boolean } = {}): Promise<CatalogImage> {
  const { db } = getRuntime();
  if (!imagesEnabled(db)) return { status: 'none', reason: 'off' };
  const item = await getItem(itemId); if (!item) return { status: 'none', reason: 'not-found' };
  const shared = sharedPhoto(db, item.id);
  if (shared) {
    const bytes = await readImage(getRuntime().config.dataDir, shared.file);
    if (bytes) return { status: 'ok', bytes, type: 'webp', etag: `"${shared.hash}"`, source: SHARED_PHOTOS };
  }
  const candidates = imageCandidates(db, item, size, opts.language, getRuntime().config, opts.allowMirror === true);
  // Erst die gespeicherten Kopien aller Stufen in Rangfolge, dann erst Abrufe: ein hängender Spiegel verzögert keine vorhandene Kopie.
  const { dataDir } = getRuntime().config;
  for (const candidate of candidates) { const hit = await cached(dataDir, candidate); if (hit) return hit; }
  let last: CatalogImage = { status: 'none', reason: 'no-source' };
  for (const candidate of candidates) {
    last = await loadCandidate(candidate);
    if (last.status === 'ok') return last;
  }
  return last;
}

/** Größe der Kopien unter `images/catalog/` in Bytes (Verwaltung, „Bilder löschen“ mit Größe). */
export async function catalogImageBytes(): Promise<number> {
  return (await listImages(getRuntime().config.dataDir, 'catalog')).reduce((sum, f) => sum + f.bytes, 0);
}
/** Entfernt alle Kopien; Nutzerfotos und freigegebene Fotos bleiben. */
export async function removeCatalogImages(): Promise<void> {
  const { dataDir } = getRuntime().config;
  await removeImageDir(dataDir, 'catalog'); const { cacheBytes, failures } = state(); cacheBytes.delete(dataDir); failures.clear();
}

/**
 * Bildadressen vieler Objekte für eine Seite (Spec Bilder B3) in Stapeln zu 500 IDs, dazu die Quellen der gezeigten Bilder für
 * die Nennung in der Fußzeile. Schlüssel: `<id>` bzw. `<id>\t<sprache>`. Genannt werden alle eingeschalteten Stufen, die liefern
 * könnten (bei Sealed freigegebenes Foto, TCGCSV, Bildspiegel), damit die tatsächlich verwendete auch nach einem Wechsel nie fehlt.
 */
export function catalogImagePaths(db: Db, requests: readonly { id: string; language?: string }[], size: ImageSize): { src: Map<string, string>; sources: string[] } {
  const src = new Map<string, string>(); const sources = new Set<string>();
  if (!imagesEnabled(db) || !requests.length) return { src, sources: [] };
  const ids = [...new Set(requests.map(r => r.id))]; const items = new Map<string, Item>();
  for (let i = 0; i < ids.length; i += 500) {
    for (const row of db.select(ITEM_COLUMNS).from(catalogItem).where(inArray(catalogItem.id, ids.slice(i, i + 500))).all()) items.set(row.id, row);
  }
  for (const r of requests) {
    const item = items.get(r.id); if (!item) continue;
    const shared = sharedPhoto(db, item.id); const candidates = imageCandidates(db, item, size, r.language);
    if (!shared && !candidates.length) continue;
    src.set(r.language ? `${r.id}\t${r.language}` : r.id, `/api/images/catalog/${encodeURIComponent(item.id)}/${size}${r.language ? `?lang=${encodeURIComponent(r.language)}` : ''}`);
    if (shared) sources.add(SHARED_PHOTOS);
    for (const candidate of candidates) sources.add(candidate.source.id);
  }
  return { src, sources: [...sources] };
}

/** Nennung der Bildquellen einer Seite (Spec Bilder B2 „Nennung“, B1a Lorcana-Hinweis), je Sprache. */
export function imageAttributions(sourceIds: readonly string[], locale: 'de' | 'en'): string[] {
  return [...(sourceIds.includes(SHARED_PHOTOS) ? [SHARED_ATTRIBUTION[locale]] : []),
    ...imageSources().filter(s => sourceIds.includes(s.id)).flatMap(s => [s.attribution[locale], ...(s.notice ? [s.notice[locale]] : [])])];
}
