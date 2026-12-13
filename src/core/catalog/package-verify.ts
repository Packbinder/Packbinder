import { createReadStream } from 'node:fs';
import { copyFile, lstat, mkdir, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createHash } from 'node:crypto';
import { createGunzip } from 'node:zlib';
import { createInterface } from 'node:readline';
import type { z } from 'zod';
import { packageAliasSchema, validateAliases, type PackageAlias } from './package-alias';
import { sourceModules } from '../modules/sources';
import { OWN_ORIGIN } from './fields';
import { directoryEntrySchema, indexSchema, manifestSchema, packageEntrySchema, revocationSchema, verifySignature, type PackageEntry } from './package-format';
export function packageError(code: string, message = code): never { throw Object.assign(new Error(message), { code }); }
export async function* readJsonl<T>(file: string, schema: z.ZodType<T>): AsyncGenerator<T> {
  const input = createReadStream(file); const unzip = createGunzip(); const lines = createInterface({ input: input.pipe(unzip), crlfDelay: Infinity });
  // readline does not forward input errors. Destroying its stream makes iteration reject.
  input.on('error', error => unzip.destroy(error));
  try { for await (const line of lines) { if (line.trim()) yield schema.parse(JSON.parse(line)); } }
  finally { lines.close(); input.destroy(); unzip.destroy(); }
}
/** Grenzen für alles, was vollständig in den Speicher gelesen wird (Plan M6 R1.2); gelten beim Abruf und beim Prüfen. */
export const METADATA_LIMITS = { sums: 1024 * 1024, sig: 1024, json: 1024 * 1024 } as const;
async function readLimited(path: string, max: number): Promise<Buffer> {
  if ((await stat(path)).size > max) packageError('TOO_LARGE', `${path}: größer als ${max} Bytes`);
  const bytes = await readFile(path); if (bytes.length > max) packageError('TOO_LARGE', `${path}: größer als ${max} Bytes`);
  return bytes;
}
async function readSums(dir: string) { return { sums: await readLimited(join(dir, 'SHA256SUMS'), METADATA_LIMITS.sums), sig: await readLimited(join(dir, 'SHA256SUMS.sig'), METADATA_LIMITS.sig) }; }
/** Zeilen aus `SHA256SUMS`: Hash und relativer Pfad ohne leere, `.`- oder `..`-Teile; doppelte Pfade sind ungültig. */
export function parseSums(sums: Buffer): Map<string, string> {
  const hashes = new Map<string, string>();
  for (const line of sums.toString('utf8').trimEnd().split('\n')) {
    const match = /^([a-f0-9]{64})  ([a-zA-Z0-9_./-]+)$/.exec(line); if (!match) packageError('SUMS_INVALID');
    const [, hash, file] = match;
    if (file.startsWith('/') || file.split('/').some(p => !p || p === '.' || p === '..') || hashes.has(file)) packageError('PATH_INVALID');
    hashes.set(file, hash);
  }
  return hashes;
}
export function keyToken(space: string, source: string, externalId: string): string { return JSON.stringify([space, source, externalId]); }
export function allowedKey(source: string): boolean { return sourceModules().some(s => s.id === source && s.packageFields.includes('keys')); }
export function validateEntryRights(entry: PackageEntry): void {
  for (const source of new Set(entry.keys.map(k => k.source))) if (sourceModules().find(s => s.id === source)?.keys === 'one' && entry.keys.filter(k => k.source === source && k.status === 'active').length > 1) packageError('KEY_CARDINALITY');
  for (const k of [...entry.keys, ...entry.priceKeys]) if (!allowedKey(k.source)) packageError('FIELD_FORBIDDEN');
  for (const [field, data] of Object.entries(entry.fields)) {
    if (!data) continue;
    if (data.origin !== OWN_ORIGIN && !sourceModules().some(s => s.id === data.origin && s.packageFields.includes(field as never))) packageError('FIELD_FORBIDDEN');
    if (['variants', 'languages'].includes(field) !== Array.isArray(data.value)) packageError('FIELD_TYPE');
  }
  if (entry.variants && JSON.stringify(entry.variants) !== JSON.stringify(entry.fields.variants?.value)) packageError('FIELD_ORIGIN_MISSING');
  if (entry.numberKey && (typeof entry.fields.number?.value !== 'string' || entry.fields.number.value.trim().toUpperCase() !== entry.numberKey)) packageError('FIELD_ORIGIN_MISSING');
  if (entry.kind === 'card' && !entry.keyOnly && (!entry.setId || !entry.numberKey || !entry.variants?.length)) packageError('INCOMPLETE_ENTRY');
  if (!entry.keyOnly && (!entry.fields.nameEn || (entry.kind === 'set' && !entry.fields.code) || (entry.kind === 'sealed' && !entry.category))) packageError('INCOMPLETE_ENTRY');
}
// Routing only: this authenticates the manifest, not the package payload.
// An import still needs verifyPackage's complete, immutable snapshot.
export async function readSignedManifest(dir: string, keysDir: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const { sums, sig } = await readSums(dir);
  if (!await verifySignature(sums, sig, keysDir)) packageError('SIGNATURE_INVALID');
  const hashes = parseSums(sums);
  async function authenticated(file: string) {
    const hash = hashes.get(file); if (!hash) packageError('FILE_MISSING');
    const path = join(dir, file); if (!(await lstat(path)).isFile()) packageError('PATH_INVALID');
    const bytes = await readLimited(path, METADATA_LIMITS.json); signal.throwIfAborted();
    if (createHash('sha256').update(bytes).digest('hex') !== hash) packageError('CHECKSUM_INVALID');
    return JSON.parse(bytes.toString('utf8'));
  }
  const raw = await authenticated('manifest.json'); if (raw.format > 1) packageError('FORMAT_UNSUPPORTED');
  const manifest = manifestSchema.parse(raw); const index = indexSchema.parse(await authenticated('index.json'));
  if (index.version !== manifest.version || new Set(index.files).size !== index.files.length || index.files.some(f => !hashes.has(f)) || [...hashes.keys()].some(f => f !== 'index.json' && !index.files.includes(f))) packageError('INDEX_INVALID');
  return manifest;
}
/** Billige Vollständigkeit für die Auswahl (Plan M6 R1.3): jede Datei aus `SHA256SUMS` liegt als Datei vor. Größen stehen
 *  nicht im Paket; den Inhalt prüft erst `verifyPackage` mit dem vollen Hash. */
export async function assertPayloadPresent(dir: string): Promise<void> {
  for (const file of parseSums((await readSums(dir)).sums).keys()) if (!(await lstat(join(dir, file)).catch(() => null))?.isFile()) packageError('FILE_MISSING', `${file} fehlt`);
}
// Copy a signed snapshot before validation. The second pass cannot see half an update.
export async function verifyPackage(dir: string, keysDir: string, signal?: AbortSignal, games?: readonly string[]) {
  const snapshot = await mkdtemp(join(tmpdir(), 'packbinder-package-')); const cleanup = () => rm(snapshot, { recursive: true, force: true });
  try {
    signal?.throwIfAborted();
    const { sums, sig } = await readSums(dir);
    if (!await verifySignature(sums, sig, keysDir)) packageError('SIGNATURE_INVALID');
    const hashes = parseSums(sums); const files = new Set(hashes.keys());
    for (const [file, hash] of hashes) {
      signal?.throwIfAborted();
      const target = join(snapshot, file); if (!(await lstat(join(dir, file))).isFile()) packageError('PATH_INVALID');
      await mkdir(dirname(target), { recursive: true }); await copyFile(join(dir, file), target);
      const digest = createHash('sha256'); for await (const bytes of createReadStream(target)) { signal?.throwIfAborted(); digest.update(bytes); }
      if (digest.digest('hex') !== hash) packageError('CHECKSUM_INVALID');
    }
    for (const name of ['index.json', 'manifest.json', 'ids.jsonl.gz', 'revocations.jsonl.gz', 'LICENSE-DATA.md']) if (!files.has(name)) packageError('FILE_MISSING');
    const raw = JSON.parse((await readLimited(join(snapshot, 'manifest.json'), METADATA_LIMITS.json)).toString('utf8')); if (raw.format > 1) packageError('FORMAT_UNSUPPORTED');
    const manifest = manifestSchema.parse(raw); const index = indexSchema.parse(JSON.parse((await readLimited(join(snapshot, 'index.json'), METADATA_LIMITS.json)).toString('utf8')));
    if (index.version !== manifest.version || new Set(index.files).size !== index.files.length || index.files.some(f => !files.has(f)) || [...files].some(f => f !== 'index.json' && !index.files.includes(f))) packageError('INDEX_INVALID');
    for (const [source, fields] of Object.entries(manifest.fields)) if (fields.some(f => !sourceModules().some(s => s.id === source && s.packageFields.includes(f)))) packageError('FIELD_FORBIDDEN');
    const ids = new Map<string, { game: string; kind: string; status: string }>();
    for await (const id of readJsonl(join(snapshot, 'ids.jsonl.gz'), directoryEntrySchema)) { signal?.throwIfAborted(); if (ids.has(id.id)) packageError('DUPLICATE_ID'); ids.set(id.id, id); }
    const revoked = new Set<string>();
    for await (const rev of readJsonl(join(snapshot, 'revocations.jsonl.gz'), revocationSchema)) {
      signal?.throwIfAborted(); if (!allowedKey(rev.source) || !ids.has(rev.wrongId)) packageError('REVOCATION_INVALID');
      const token = keyToken(rev.keyspace, rev.source, rev.externalId) + rev.wrongId; if (revoked.has(token)) packageError('REVOCATION_INVALID'); revoked.add(token);
    }
    const aliases: PackageAlias[] = [];
    if (files.has('aliases.jsonl.gz')) for await (const alias of readJsonl(join(snapshot, 'aliases.jsonl.gz'), packageAliasSchema)) { signal?.throwIfAborted(); aliases.push(alias); }
    validateAliases(aliases, ids);
    const aliased = new Set(aliases.map(a => a.oldId));
    const seen = new Set<string>(); const keys = new Set<string>(); const gameFiles = new Set<string>();
    for (const [game, info] of Object.entries(manifest.games)) {
      if (!files.has(info.file) || gameFiles.has(info.file) || ['ids.jsonl.gz', 'revocations.jsonl.gz', 'aliases.jsonl.gz'].includes(info.file)) packageError('FILE_INVALID'); gameFiles.add(info.file);
      if (games?.length && !games.includes(game)) continue;
      const sets = new Set<string>(); let setCount = 0; let itemCount = 0; let keyOnly = 0; let itemsStarted = false;
      for await (const entry of readJsonl(join(snapshot, info.file), packageEntrySchema)) {
        signal?.throwIfAborted(); validateEntryRights(entry);
        if (aliased.has(entry.id)) packageError('ALIAS_EXPORTED');
        const id = ids.get(entry.id); if (seen.has(entry.id) || !id || id.game !== game || id.kind !== entry.kind || id.status !== 'active') packageError('ID_INVALID'); seen.add(entry.id);
        if (entry.kind === 'set') { if (itemsStarted || entry.setId) packageError('SET_ORDER'); sets.add(entry.id); setCount++; } else { itemsStarted = true; itemCount++; }
        if (entry.setId && !sets.has(entry.setId)) packageError('SET_MISSING');
        if (entry.keyOnly) keyOnly++;
        for (const key of entry.keys) {
          const token = keyToken(entry.kind === 'set' ? 'set' : 'item', key.source, key.externalId);
          if (keys.has(token) || revoked.has(token + entry.id)) packageError('KEY_CONFLICT'); keys.add(token);
        }
      }
      if (setCount !== info.sets || itemCount !== info.items || keyOnly !== info.keyOnly) packageError('COUNTS_INVALID');
    }
    return { dir: snapshot, manifest, ids, aliases, cleanup };
  } catch (e) { await cleanup(); throw e; }
}
