import { inArray } from 'drizzle-orm';
import { readdir, mkdir, writeFile, rename, mkdtemp, open, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { createWriteStream } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { execFileSync } from 'node:child_process';
import { z } from 'zod';
import { packageAliasSchema, validateAliases, type PackageAlias } from './package-alias';
import type { Db } from '../db/client';
import { createPackageStatements } from '../db/package-statements';
import { catalogItem } from '../db/schema/catalog';
import { sourceModules } from '../modules/sources';
import { packageIdSchema, kindSchema, versionSchema, revocationSchema, packageKeySchema, type PackageEntry } from './package-format';
import { canonicalHash, sourceKeySchema } from './records';
import { allowedKey, keyToken } from './package-verify';
import { replaceBuilderRegister, applyPackageAlias } from './package-import';
const word = z.string().min(1); const gameName = /^[a-z0-9-]+$/;
const registrySchema = z.strictObject({ id: packageIdSchema, game: word, kind: kindSchema, createdAt: word });
const mappingSchema = z.strictObject({ id: packageIdSchema, keyspace: z.enum(['set', 'item']), ...packageKeySchema.shape, since: versionSchema });
const historySchema = revocationSchema.extend({ reason: word, since: versionSchema });
const blockSchema = z.strictObject({ keyspace: z.enum(['set', 'item']), ...sourceKeySchema.shape, id: packageIdSchema.optional(), reason: word, since: versionSchema });
const moveSchema = z.strictObject({ newKey: sourceKeySchema, setId: packageIdSchema, numbering: z.literal('same'), since: versionSchema });
export type CatalogData = {
  aliases: (PackageAlias & { game: string })[];
  registry: z.infer<typeof registrySchema>[];
  mappings: (z.infer<typeof mappingSchema> & { game: string })[];
  revocations: (z.infer<typeof historySchema> & { game: string })[];
  blocked: (z.infer<typeof blockSchema> & { game: string })[];
  moves: (z.infer<typeof moveSchema> & { game: string })[];
};
export function emptyCatalogData(): CatalogData { return { aliases: [], registry: [], mappings: [], revocations: [], blocked: [], moves: [] }; }
export function lexical(a: string, b: string): number { return a < b ? -1 : a > b ? 1 : 0; }
function sortKey(type: string, r: Record<string, unknown>): string {
  return type === 'aliases' ? String(r.oldId) : type === 'registry' ? String(r.id) : type === 'moves' ? JSON.stringify([r.setId, r.newKey]) : JSON.stringify([r.keyspace, ...(type === 'mappings' ? [] : [r.source]), r.externalId, r.wrongId ?? r.id ?? '']);
}
async function dataFiles(dir: string, prefix = ''): Promise<string[]> {
  const entries = await readdir(join(dir, prefix), { withFileTypes: true }).catch(e => { if (e.code === 'ENOENT') return []; throw e; }); const result: string[] = [];
  for (const e of entries) {
    const path = prefix ? `${prefix}/${e.name}` : e.name;
    if (!prefix && !['registry', 'mappings', 'revocations', 'blocked', 'moves', 'aliases'].includes(e.name)) continue;
    if (e.isDirectory()) result.push(...await dataFiles(dir, path)); else if (e.isFile() && e.name.endsWith('.jsonl')) result.push(path); else throw new Error(`Ungültige Register-Datei: ${path}`);
  }
  return result;
}
async function parseData(files: string[], read: (file: string) => AsyncIterable<string>): Promise<CatalogData> {
  const data = emptyCatalogData();
  for (const file of files) {
    const parts = file.split('/'); const type = parts[0] as keyof CatalogData;
    const game = (type === 'mappings' ? parts[1] : parts[1]?.replace(/\.jsonl$/, ''));
    if (!gameName.test(game ?? '') || parts.length !== (type === 'mappings' ? 3 : 2)) throw new Error(`Ungültiger Register-Pfad ${file}`);
    const source = type === 'mappings' ? parts[2].replace(/\.jsonl$/, '') : null;
    let previous: string | undefined;
    for await (const line of read(file)) {
      if (!line.trim()) continue;
      const raw = JSON.parse(line); const schema = { registry: registrySchema, mappings: mappingSchema, revocations: historySchema, blocked: blockSchema, moves: moveSchema, aliases: packageAliasSchema }[type];
      if (!schema) throw new Error(`Ungültige Datei ${file}`);
      const row = schema.parse(raw); const key = sortKey(type, row);
      if (previous !== undefined && lexical(previous, key) > 0) throw new Error(`Unsortiert ${file}`); previous = key;
      if (type === 'registry' && raw.game !== game || source && raw.source !== source) throw new Error(`Pfad widerspricht Zeile ${file}`);
      (data[type] as unknown[]).push(type === 'registry' ? row : { ...row, game });
    }
  }
  return data;
}
async function* dataLines(file: string) {
  const handle = await open(file);
  try { for await (const line of handle.readLines()) yield line; }
  finally { await handle.close(); }
}
export async function readCatalogData(dir: string): Promise<CatalogData> { return parseData(await dataFiles(dir), f => dataLines(join(dir, f))); }
export function catalogDataIndex(data: CatalogData) {
  const mappings = new Map<string, CatalogData['mappings'][number]>(); const byId = new Map<string, CatalogData['mappings']>();
  for (const m of data.mappings) { mappings.set(keyToken(m.keyspace, m.source, m.externalId), m); const group = byId.get(m.id) ?? []; group.push(m); byId.set(m.id, group); }
  return { mappings, byId, ids: new Map(data.registry.map(r => [r.id, r])),
    revoked: new Set(data.revocations.map(r => keyToken(r.keyspace, r.source, r.externalId) + r.wrongId)),
    blocked: new Set(data.blocked.map(r => keyToken(r.keyspace, r.source, r.externalId) + (r.id ?? ''))) };
}
export function validateCatalogData(data: CatalogData): void {
  const ids = new Map(data.registry.map(r => [r.id, r]));
  const revoked = new Set(data.revocations.map(r => keyToken(r.keyspace, r.source, r.externalId) + r.wrongId));
  const blocked = new Set(data.blocked.map(r => keyToken(r.keyspace, r.source, r.externalId) + (r.id ?? ''))); if (ids.size !== data.registry.length) throw new Error('Doppelte ID');
  validateAliases(data.aliases, ids);
  const aliased = new Set(data.aliases.map(a => a.oldId));
  const seen = new Set<string>();
  for (const m of data.mappings) {
    const id = ids.get(m.id); const key = keyToken(m.keyspace, m.source, m.externalId);
    if (seen.has(key)) throw new Error('Doppelter Schlüssel'); seen.add(key);
    if (!id || id.game !== m.game || (m.keyspace === 'set') !== (id.kind === 'set')) throw new Error('Fehlende ID oder falsche Art');
    if (m.status === 'active' && aliased.has(m.id)) throw new Error('Aktive Zuordnung auf Alias-oldId');
    if (!allowedKey(m.source)) throw new Error('Quelle gibt keys nicht frei');
    if (revoked.has(key + m.id) || blocked.has(key) || blocked.has(key + m.id)) throw new Error('Widerrufene oder gesperrte Zuordnung');
  }
  for (const source of sourceModules().filter(s => s.keys === 'one')) {
    const active = new Set<string>();
    for (const m of data.mappings.filter(m => m.source === source.id && m.status === 'active')) { const token = JSON.stringify([m.keyspace, m.id]); if (active.has(token)) throw new Error('Mehrere aktive Schlüssel einer one-Quelle'); active.add(token); }
  }
  for (const type of ['revocations', 'blocked'] as const) {
    const rows = data[type]; const tokens = rows.map(r => JSON.stringify([r.keyspace, r.source, r.externalId, 'wrongId' in r ? r.wrongId : r.id ?? ''])); if (new Set(tokens).size !== rows.length) throw new Error('Doppelte Sperre');
    for (const r of rows) {
      if (!allowedKey(r.source)) throw new Error('Quelle gibt keys nicht frei');
      const id = 'wrongId' in r ? r.wrongId : r.id; const registered = id ? ids.get(id) : undefined;
      if (id && (!registered || registered.game !== r.game || (registered.kind === 'set') !== (r.keyspace === 'set'))) throw new Error('Widerruf/Sperre mit falscher ID');
    }
  }
  for (const move of data.moves) if (!allowedKey(move.newKey.source) || ids.get(move.setId)?.kind !== 'set' || ids.get(move.setId)?.game !== move.game) throw new Error('Ungültiger Set-Umzug');
}
// Admission checks apply only to new aliases. Later key corrections cannot invalidate an existing alias.
function checkNewAliases(data: CatalogData, old: CatalogData): void {
  const previous = new Set(old.aliases.map(canonicalHash));
  const revoked = new Set(data.revocations.map(r => r.wrongId));
  const oneSources = new Set(sourceModules().filter(s => s.keys === 'one').map(s => s.id));
  const keys = new Map<string, Map<string, Set<string>>>();
  for (const m of [...old.mappings, ...data.mappings]) {
    if (m.status !== 'active' || m.keyspace !== 'item' || !oneSources.has(m.source)) continue;
    const bySource = keys.get(m.id) ?? new Map<string, Set<string>>(); keys.set(m.id, bySource);
    const externalIds = bySource.get(m.source) ?? new Set<string>(); bySource.set(m.source, externalIds); externalIds.add(m.externalId);
  }
  for (const alias of data.aliases.filter(a => !previous.has(canonicalHash(a)))) {
    if (revoked.has(alias.oldId) || revoked.has(alias.newId)) throw new Error('Neuer Alias mit Schlüssel-Widerruf am Endpunkt');
    for (const [source, oldKeys] of keys.get(alias.oldId) ?? []) {
      const targetKeys = keys.get(alias.newId)?.get(source);
      // Moving the very same key from oldId to newId is the alias operation itself.
      if (targetKeys && [...oldKeys].some(key => [...targetKeys].some(target => target !== key))) throw new Error('Alias-Konflikt: aktive Schlüssel einer keys:one-Quelle auf beiden Objekten');
    }
  }
}
export async function checkCatalogData(dir: string, base?: string): Promise<void> {
  const data = await readCatalogData(dir); validateCatalogData(data);
  if (!base) return;
  const files = execFileSync('git', ['-C', dir, 'ls-tree', '-r', '--name-only', base, '--', 'registry', 'mappings', 'revocations', 'blocked', 'moves', 'aliases'], { encoding: 'utf8' }).trim().split('\n').filter(f => f.endsWith('.jsonl'));
  const temp = await mkdtemp(join(tmpdir(), 'packbinder-register-')); let old: CatalogData;
  try {
    old = await parseData(files, async function* (f) {
      const file = join(temp, 'base.jsonl'); const handle = await open(file, 'w');
      try { execFileSync('git', ['-C', dir, 'show', `${base}:${f}`], { stdio: ['ignore', handle.fd, 'pipe'] }); } finally { await handle.close(); }
      yield* dataLines(file);
    });
  } finally { await rm(temp, { recursive: true, force: true }); }
  checkNewAliases(data, old);
  for (const type of ['registry', 'revocations', 'blocked', 'aliases'] as const) {
    const current = new Set((data[type] as unknown[]).map(canonicalHash));
    for (const row of old[type]) {
      if (type !== 'registry' && 'source' in row && !allowedKey(row.source)) continue;
      if (!current.has(canonicalHash(row))) throw new Error(`Append-only verletzt: ${type}`);
    }
  }
  const { mappings, revoked } = catalogDataIndex(data);
  for (const prev of old.mappings) {
    const key = keyToken(prev.keyspace, prev.source, prev.externalId); const next = mappings.get(key); if (!next) continue;
    if (prev.id !== next.id && !data.aliases.some(a => a.oldId === prev.id && a.newId === next.id) && !revoked.has(key + prev.id)) throw new Error('ID-Wechsel ohne Widerruf');
    if (prev.id === next.id && (prev.since !== next.since || prev.game !== next.game || prev.status === 'former' && next.status !== 'former')) throw new Error('Unzulässige Änderung der Zuordnung');
  }
}
export async function atomicJson(file: string, value: unknown): Promise<void> { await mkdir(dirname(file), { recursive: true }); const temp = `${file}.tmp`; await writeFile(temp, JSON.stringify(value, null, 2) + '\n'); await rename(temp, file); }
export async function writeCatalogData(dir: string, data: CatalogData): Promise<void> {
  const grouped = new Map<string, { type: string; rows: Record<string, unknown>[] }>();
  for (const [type, rows] of Object.entries(data)) for (const row of rows) {
    const { game } = row; const file = type === 'mappings' ? `mappings/${game}/${'source' in row ? row.source : ''}.jsonl` : `${type}/${game}.jsonl`;
    const group = grouped.get(file) ?? { type, rows: [] }; group.rows.push(row); grouped.set(file, group);
  }
  // Also empty files whose last mapping was removed; no stale keys survive a rights withdrawal.
  for (const file of await dataFiles(dir)) if (!grouped.has(file)) grouped.set(file, { type: file.split('/')[0], rows: [] });
  for (const [file, { type, rows }] of grouped) {
    rows.sort((a, b) => lexical(sortKey(type, a), sortKey(type, b))); const target = join(dir, file); await mkdir(dirname(target), { recursive: true });
    const lines = (function* () {
      for (const row of rows) {
        if (type === 'registry') yield JSON.stringify(row) + '\n';
        else { const { game: _game, ...rest } = row; void _game; yield JSON.stringify(rest) + '\n'; }
      }
    })();
    await pipeline(Readable.from(lines), createWriteStream(`${target}.tmp`)); await rename(`${target}.tmp`, target);
  }
}
type AliasFinding = { reason: string; game: string; ownerId: string; itemId: string };
// Recheck aliases after sources have materialized their endpoints, without rebuilding all mappings.
export function applyCatalogAliases(db: Db, data: CatalogData): { findings: AliasFinding[]; deferred: Set<string> } {
  const findings: AliasFinding[] = []; const deferred = new Set<string>();
  for (const alias of data.aliases) {
    if (!db.select({ id: catalogItem.id }).from(catalogItem).where(inArray(catalogItem.id, [alias.oldId, alias.newId])).get()) continue;
    if (!applyPackageAlias(db, alias.game, 'register', alias)) {
      findings.push({ reason: 'Alias-Konflikt', game: alias.game, ownerId: alias.oldId, itemId: alias.newId });
      deferred.add(alias.newId);
    }
  }
  return { findings, deferred };
}
export async function applyCatalogRegister(db: Db, data: CatalogData): Promise<AliasFinding[]> {
  validateCatalogData(data);
  const { findings, deferred } = applyCatalogAliases(db, data);
  const aliased = new Set(data.aliases.map(a => a.oldId));
  // Reuse register rows, and emit one mapping/entry at a time. In particular, do not
  // duplicate the full local key tables and all PackageEntry objects for a warm build.
  const byId = new Map<string, CatalogData['mappings']>();
  for (const row of data.mappings) { const rows = byId.get(row.id) ?? []; rows.push(row); byId.set(row.id, rows); }
  const existing = createPackageStatements(db);
  for (const gameId of new Set(data.registry.map(r => r.game))) {
    const revs = data.revocations.filter(r => r.game === gameId).map(r => ({ keyspace: r.keyspace, source: r.source, externalId: r.externalId, wrongId: r.wrongId }));
    function* mappings() {
      for (const m of data.mappings) if (m.game === gameId) yield { keyspace: m.keyspace, source: m.source, externalId: m.externalId, packageId: m.id, status: m.status };
    }
    function* entries(): Generator<PackageEntry> {
      // Sets must precede objects. Preserve registry order within each kind.
      for (const set of [true, false]) for (const r of data.registry) {
        if (r.game !== gameId || (r.kind === 'set') !== set || aliased.has(r.id)) continue;
        const rows = byId.get(r.id) ?? [];
        const table = set ? existing.set : existing.item; const aliases = set ? existing.setAlias : existing.alias;
        const keys = set ? existing.setKey : existing.itemKey;
        if (!table.has('id=?', r.id) && !aliases.has('old_id=?', r.id) && !rows.some(k => keys.has('source=? AND external_id=?', k.source, k.externalId))) continue;
        if (rows.length) yield { id: r.id, kind: r.kind, keys: rows.map(({ source, externalId, status }) => ({ source, externalId, status })), keyOnly: true, fields: {}, priceKeys: [] };
      }
    }
    replaceBuilderRegister(db, { gameId, version: 'register', keys: mappings(), entries: entries(), revocations: revs, deferItemIds: deferred });
  }
  return findings;
}

export function catalogDataHash(data: CatalogData): string { return canonicalHash(Object.fromEntries(Object.entries(data).map(([key, rows]) => [key, rows.map(row => ({ row, hash: canonicalHash(row) })).sort((a, b) => lexical(a.hash, b.hash)).map(r => r.row)]))); }
