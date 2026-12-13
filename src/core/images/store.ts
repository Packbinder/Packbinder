import { createHash, randomBytes } from 'node:crypto';
import { link, lstat, mkdir, open, readdir, realpath, rename, rm, stat, statfs, unlink, utimes } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';

// Bildspeicher unter `DATA_DIR/images/` (Spec Bilder B2/B4/B1d): `catalog/` ist neu ladbar und nicht in der Sicherung,
// `user/` und `shared/` gehören hinein. Jeder Pfad liegt real unter `realpath(DATA_DIR)/images/`, kein Teil ist ein Symlink.
export type ImageArea = 'catalog' | 'user' | 'shared';
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';
function unsafe(path: string): never { throw Object.assign(new Error(`${path}: Symlink oder nicht unter DATA_DIR/images/`), { code: 'PATH_UNSAFE' }); }
export function imagesDir(dataDir: string): string { return join(dataDir, 'images'); }
/** Eigenes Foto: je Stand eine unveränderliche Datei `user/<userId>/<entryId>.<sha256>.webp` (Spec Bilder B4). */
export function userPhotoRel(userId: string, entryId: string, hash: string): string { return `user/${userId}/${entryId}.${hash}.webp`; }

/**
 * Prüft vor jedem Lesen, Schreiben und Löschen jeden vorhandenen Ordner von `DATA_DIR/images/` bis zum Ziel: kein Symlink und
 * real genau dort, wo der Pfad hinzeigt. Ein Symlink bricht mit `PATH_UNSAFE` ab, bevor etwas geändert wird.
 */
export async function assertImagePath(dataDir: string, rel: string): Promise<string> {
  const parts = rel.split('/');
  if (parts.some(p => !p || p === '.' || p === '..' || p.includes(sep) || p.includes('\\'))) unsafe(rel);
  let root: string;
  try { root = await realpath(dataDir); } catch (error) { if (missing(error)) return join(dataDir, 'images', ...parts); throw error; }
  const target = join(dataDir, 'images', ...parts);
  let path = join(dataDir, 'images'); let real = join(root, 'images');
  for (const part of ['', ...parts]) {
    if (part) { path = join(path, part); real = join(real, part); }
    let info;
    try { info = await lstat(path); } catch (error) { if (missing(error)) break; throw error; }
    if (info.isSymbolicLink() || await realpath(path) !== real) unsafe(path);
  }
  return target;
}

/** Schreibt `bytes` vollständig in eine neue Temp-Datei neben `target`; scheitert Schreiben oder `sync`, fällt sie wieder weg. */
async function writeTemp(target: string, bytes: Uint8Array): Promise<string> {
  const temp = `${target}.${randomBytes(6).toString('hex')}.tmp`;
  const file = await open(temp, 'wx', 0o600);
  try { await file.writeFile(bytes); await file.sync(); } catch (error) { await file.close(); await rm(temp, { force: true }); throw error; }
  await file.close();
  return temp;
}

/** Schreibt atomar über eine Temp-Datei im selben Ordner und `rename`. */
export async function writeImage(dataDir: string, rel: string, bytes: Uint8Array): Promise<void> {
  const target = await assertImagePath(dataDir, rel);
  await mkdir(dirname(target), { recursive: true });
  await assertImagePath(dataDir, rel);
  const temp = await writeTemp(target, bytes);
  try { await rename(temp, target); } catch (error) { await rm(temp, { force: true }); throw error; }
}

/**
 * Veröffentlicht eine unveränderliche Datei unter ihrem Hash-Pfad (eigene Fotos, freigegebene Fotos): Temp-Datei, dann `link` aufs
 * Ziel, das nie überschrieben wird (`EEXIST` wie `O_EXCL`). Eine vorhandene Datei gleichen Namens gilt nur mit passendem SHA-256;
 * sonst wird sie ersetzt. `hash` muss der Hash von `bytes` sein.
 */
export async function publishImage(dataDir: string, rel: string, bytes: Uint8Array, hash: string): Promise<void> {
  const sha = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');
  if (sha(bytes) !== hash) throw new Error(`${rel}: Hash passt nicht zu den Bytes`);
  const target = await assertImagePath(dataDir, rel);
  await mkdir(dirname(target), { recursive: true });
  await assertImagePath(dataDir, rel);
  const temp = await writeTemp(target, bytes);
  try {
    for (let attempt = 0; ; attempt++) {
      try { await link(temp, target); return; } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
      const existing = await readImage(dataDir, rel);
      if (existing && sha(existing) === hash) return;
      if (attempt) throw Object.assign(new Error(`${rel}: vorhandene Datei mit falschem Inhalt`), { code: 'PATH_UNSAFE' });
      await unlink(target).catch(error => { if (!missing(error)) throw error; });
    }
  } finally { await rm(temp, { force: true }); }
}

export async function readImage(dataDir: string, rel: string): Promise<Buffer | null> {
  const path = await assertImagePath(dataDir, rel);
  let info;
  try { info = await lstat(path); } catch (error) { if (missing(error)) return null; throw error; }
  if (!info.isFile()) unsafe(path);
  // Zwischen `lstat` und `open` entfernt (Verdrängen, Löschen in der Verwaltung): fehlt, kein Fehler.
  let file;
  try { file = await open(path, 'r'); } catch (error) { if (missing(error)) return null; throw error; }
  try { return await file.readFile(); } finally { await file.close(); }
}
export async function removeImage(dataDir: string, rel: string): Promise<void> {
  const path = await assertImagePath(dataDir, rel);
  await unlink(path).catch(error => { if (!missing(error)) throw error; });
}
/** Löscht einen Ordner unter `DATA_DIR/images/` samt Inhalt. */
export async function removeImageDir(dataDir: string, rel: string): Promise<void> {
  const path = await assertImagePath(dataDir, rel);
  await rm(path, { recursive: true, force: true });
}
/** Merkt „zuletzt gezeigt“ als Änderungszeit, höchstens einmal je Minute. */
export async function touchImage(dataDir: string, rel: string, now = new Date()): Promise<void> {
  const path = await assertImagePath(dataDir, rel);
  try { if (now.getTime() - (await stat(path)).mtimeMs > 60_000) await utimes(path, now, now); } catch (error) { if (!missing(error)) throw error; }
}

export type StoredImage = { rel: string; bytes: number; mtimeMs: number };
/** Alle Dateien eines Bereichs (oder Unterordners, z. B. `user/<id>`) mit Größe und Änderungszeit; Symlinks brechen ab. */
export async function listImages(dataDir: string, area: ImageArea | `${ImageArea}/${string}`): Promise<StoredImage[]> {
  const base = await assertImagePath(dataDir, area); const out: StoredImage[] = [];
  async function walk(dir: string) {
    let entries;
    try { entries = await readdir(dir, { withFileTypes: true }); } catch (error) { if (missing(error)) return; throw error; }
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (entry.isSymbolicLink()) unsafe(path);
      if (entry.isDirectory()) await walk(path);
      else if (entry.isFile() && !entry.name.endsWith('.tmp')) { const s = await lstat(path); out.push({ rel: `${area}/${relative(base, path).split(sep).join('/')}`, bytes: s.size, mtimeMs: s.mtimeMs }); }
    }
  }
  await walk(base); return out;
}

/** Freier Platz auf dem Datenträger von `DATA_DIR` in Bytes. */
export async function freeBytes(dataDir: string): Promise<number> {
  const s = await statfs(dataDir); return Number(s.bavail) * Number(s.bsize);
}
