import { readdir, readFile, mkdir, readlink, rm, symlink, rename, copyFile, writeFile, open, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createHash, sign } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { createGzip } from 'node:zlib';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { createWriteStream } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { ulid } from 'ulidx';
import { asc, eq, gt, inArray } from 'drizzle-orm';
import { openDatabase, closeDatabase, type Db } from '../db/client';
import { runMigrations } from '../db/migrate';
import { backupDatabase } from '../db/backup';
import { catalogAlias, catalogGame, catalogSet, catalogItem, catalogSetKey, catalogSourceKey, catalogPriceKey, catalogCandidate, catalogSetImport } from '../db/schema/catalog';
import { gameModules } from '../modules/games';
import { sourceModules } from '../modules/sources';
import { OWN_ORIGIN, catalogFieldSchema } from './fields';
import { canonicalJson, canonicalHash, catalogRecordSchema, type CatalogRecord } from './records';
import { isLocalId } from './ids';
import { syncGame } from './sync';
import { createCatalogBudget } from './budget';
import type { ApplyResult } from './apply';
import { allowedKey, keyToken, validateEntryRights } from './package-verify';
import { compareVersion, manifestSchema, packageEntrySchema, directoryEntrySchema, versionSchema, type PackageEntry, type PackageManifest, type Revocation } from './package-format';
import { readCatalogData, writeCatalogData, validateCatalogData, applyCatalogAliases, applyCatalogRegister, atomicJson, lexical, catalogDataHash, catalogDataIndex, type CatalogData } from './catalog-data';
type BuildPhases = { fetchMs: number; reconcileMs: number; exportMs: number; registerProposalMs: number };
type Status = { packageChanged: boolean; registerChanged: boolean; newFindings: boolean };
type Finding = { reason: string; game: string; keys?: unknown; oldSet?: string; source?: string; externalId?: string; ownerId?: string; itemId?: string };
type BuildMeta = { generation: string; buildId?: string; outDir: string; dataDir: string; workDir: string; dataHash: string; baseDataHash: string; contentHash: string; publishedVersion?: string; version: string; games: string[]; exportedGames: string[] };
async function maybeJson<T>(file: string): Promise<T | undefined> { try { return JSON.parse(await readFile(file, 'utf8')); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return; throw e; } }
function publishedFromGit(dataDir: string): PackageManifest | undefined {
  for (const ref of ['origin/package', 'package']) try { return manifestSchema.parse(JSON.parse(execFileSync('git', ['-C', dataDir, 'show', `${ref}:manifest.json`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }))); } catch { /* first package has no published branch */ }
}
export function nextVersion(previous: string | undefined, at = new Date()): string {
  const day = at.toISOString().slice(0, 10).replaceAll('-', ''); if (!previous) return `${day}.1`;
  versionSchema.parse(previous); const [oldDay, n] = previous.split('.');
  return day > oldDay ? `${day}.1` : `${oldDay}.${BigInt(n) + 1n}`;
}
async function currentGeneration(workDir: string): Promise<string | undefined> {
  try { const target = await readlink(join(workDir, 'current')); if (!/^gen-\d+$/.test(target)) throw new Error('Ungültiger current-Zeiger'); return target; }
  catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return; throw e; }
}
async function initialize(dir: string, games: string[]): Promise<Db> {
  const db = await openDatabase(dir);
  try {
    await runMigrations(db, { migrationsDir: resolve('drizzle') });
    for (const id of games) {
      const game = gameModules().find(g => g.manifest.id === id); if (!game) throw new Error(`Unbekanntes Spiel ${id}`);
      db.insert(catalogGame).values({ id, kind: game.manifest.kind, enabled: true, updatedAt: new Date().toISOString() }).onConflictDoNothing().run();
    }
    return db;
  } catch (e) { await closeDatabase(db); throw e; }
}
async function recoverRegister(workDir: string, data: CatalogData, games: string[]): Promise<void> {
  const current = await currentGeneration(workDir); if (!current) return;
  const dir = join(workDir, current); const hash = catalogDataHash(data);
  if ((await maybeJson<{ hash: string }>(join(dir, 'register-applied.json')))?.hash === hash) return;
  const db = await initialize(dir, games);
  try { await applyCatalogRegister(db, data); } finally { await closeDatabase(db); }
  await atomicJson(join(dir, 'register-applied.json'), { hash });
}
function* scanRows<T extends { id: string }>(page: (after: string) => T[]): Generator<T> {
  let after = '';
  for (;;) { const rows = page(after); if (!rows.length) return; yield* rows; after = rows[rows.length - 1].id; }
}
type Observation = { total: number; votes: Map<string, number> };
function groupBy<T>(rows: T[], key: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) { const token = key(row); const group = groups.get(token) ?? []; group.push(row); groups.set(token, group); }
  return groups;
}
function observeDelivered(db: Db) {
  const observations = new Map<string, Observation>();
  const refreshedItems = new Set<string>();
  // Snapshot ownership before syncing, retaining only identity and set membership.
  // Looking up live rows would let earlier batches change later set-move votes.
  const owners = new Map<string, { id: string; setId: string | null; gameId: string }>();
  let after = '';
  for (;;) {
    const items = db.select({ id: catalogItem.id, setId: catalogItem.setId, gameId: catalogItem.gameId }).from(catalogItem).where(gt(catalogItem.id, after)).orderBy(asc(catalogItem.id)).limit(500).all();
    if (!items.length) break;
    const membership = new Map(items.map(i => [i.id, i]));
    for (const k of db.select().from(catalogSourceKey).where(inArray(catalogSourceKey.itemId, items.map(i => i.id))).all()) owners.set(keyToken('item', k.source, k.externalId), membership.get(k.itemId)!);
    after = items[items.length - 1].id;
  }
  return { observations, refreshedItems, record(game: string, r: CatalogRecord) {
    if (r.type === 'set') for (const k of r.keys) observations.set(keyToken(game, k.source, k.externalId), { total: 0, votes: new Map() });
    const primary = gameModules().find(g => g.manifest.id === game)!.manifest.primarySource;
    if (r.type === 'card' || r.type === 'sealed') {
      const keys = r.type === 'card' ? r.sourceKeys : r.keys;
      const source = keys.some(k => k.source === primary) ? primary : r.type === 'sealed' ? r.category.source : primary;
      for (const k of keys.filter(k => k.source === source)) {
        const owner = owners.get(keyToken('item', k.source, k.externalId));
        if (owner?.gameId === game) refreshedItems.add(owner.id);
      }
    }
    if (r.type !== 'card') return;
    const token = keyToken(game, r.setKey.source, r.setKey.externalId); const group = observations.get(token) ?? { total: 0, votes: new Map() }; observations.set(token, group); group.total++;
    const sets = new Set(r.sourceKeys.filter(k => k.source !== primary).flatMap(k => { const owner = owners.get(keyToken('item', k.source, k.externalId)); return owner?.setId && owner.gameId === game ? [owner.setId] : []; }));
    if (sets.size === 1) { const set = [...sets][0]; group.votes.set(set, (group.votes.get(set) ?? 0) + 1); }
  } };
}
function detectMoves(db: Db, data: CatalogData, findings: Finding[], delivered: Map<string, Observation>): Set<string> {
  const sets = db.select().from(catalogSet).all(); const sk = groupBy(db.select().from(catalogSetKey).all(), k => k.setId); const withheld = new Set<string>();
  for (const set of sets.filter(s => isLocalId(s.id))) {
    const keys = sk.get(set.id) ?? [];
    const observed = keys.map(k => delivered.get(keyToken(set.gameId, k.source, k.externalId))).filter((g): g is Observation => Boolean(g)).sort((a, b) => b.total - a.total)[0];
    if (!observed) continue;
    for (const [oldSet, count] of observed.votes) if (oldSet !== set.id && count >= 5 && count > observed.total / 2) {
      withheld.add(set.id); findings.push({ reason: 'möglicher Set-Umzug', game: set.gameId, oldSet, keys: keys.filter(k => allowedKey(k.source)).map(({ source, externalId }) => ({ source, externalId })) });
      // Withheld sets must be delivered again next time, not skipped as complete.
      db.update(catalogSetImport).set({ status: 'partial' }).where(eq(catalogSetImport.setId, set.id)).run();
    }
  }
  for (const move of data.moves) findings.push({ reason: 'Set-Umzug vorgemerkt; Anwenden nach v0.1', game: move.game, oldSet: move.setId, keys: move.newKey });
  return withheld;
}
async function exportEntries(db: Db, original: CatalogData, selected: string[], findings: Finding[], delivered: Map<string, Observation>, outDir: string, phases: BuildPhases) {
  const proposalStart = performance.now();
  const data = original;
  // A rights withdrawal removes source keys everywhere in the proposed data repository.
  data.mappings = data.mappings.filter(m => allowedKey(m.source)); data.revocations = data.revocations.filter(m => allowedKey(m.source)); data.blocked = data.blocked.filter(m => allowedKey(m.source));
  const withheldSets = detectMoves(db, data, findings, delivered);
  const aliased = new Set(data.aliases.map(a => a.oldId));
  function* records() {
    for (const s of scanRows(after => db.select().from(catalogSet).where(gt(catalogSet.id, after)).orderBy(asc(catalogSet.id)).limit(500).all())) if (selected.includes(s.gameId)) yield { ...s, kind: 'set' as const };
    for (const i of scanRows(after => db.select().from(catalogItem).where(gt(catalogItem.id, after)).orderBy(asc(catalogItem.id)).limit(500).all())) if (selected.includes(i.gameId) && i.status === 'active' && !aliased.has(i.id)) yield i;
  }
  const ids = new Map<string, string>(); const claimed = new Map<string, string>(); const index = catalogDataIndex(data);
  const oneSources = new Set(sourceModules().filter(s => s.keys === 'one').map(s => s.id));
  const active = new Map(data.mappings.filter(m => m.status === 'active' && oneSources.has(m.source)).map(m => [keyToken(m.keyspace, m.source, m.id), m]));
  const recordIds = new Set<string>(); const setIds = new Set<string>();
  const byGame: Record<string, string[]> = Object.fromEntries(selected.map(g => [g, []]));
  for (const r of scanRows(after => db.select({ id: catalogSet.id }).from(catalogSet).where(gt(catalogSet.id, after)).orderBy(asc(catalogSet.id)).limit(500).all())) { recordIds.add(r.id); setIds.add(r.id); }
  for (const r of scanRows(after => db.select({ id: catalogItem.id }).from(catalogItem).where(gt(catalogItem.id, after)).orderBy(asc(catalogItem.id)).limit(500).all())) recordIds.add(r.id);
  const forbidden = (space: string, source: string, externalId: string, id: string) => {
    const key = keyToken(space, source, externalId); return index.blocked.has(key) || index.blocked.has(key + id) || index.revoked.has(key + id);
  };
  for (const r of records()) {
    if (withheldSets.has(r.id) || 'setId' in r && r.setId && withheldSets.has(r.setId)) continue;
    const space = r.kind === 'set' ? 'set' : 'item';
    const keys = (space === 'set' ? db.select().from(catalogSetKey).where(eq(catalogSetKey.setId, r.id)).all() : db.select().from(catalogSourceKey).where(eq(catalogSourceKey.itemId, r.id)).all()).filter(k => allowedKey(k.source));
    const allowed = keys.filter(k => !forbidden(space, k.source, k.externalId, r.id));
    if (!allowed.length) { findings.push({ reason: 'ohne Schlüssel', game: r.gameId }); continue; }
    const mapped = new Set(allowed.flatMap(k => { const m = index.mappings.get(keyToken(space, k.source, k.externalId)); return m ? [m.id] : []; }));
    const mappedId = [...mapped][0];
    if (mapped.size > 1 || mappedId && ((!isLocalId(r.id) && mappedId !== r.id) || (recordIds.has(mappedId) && mappedId !== r.id) || (claimed.has(mappedId) && claimed.get(mappedId) !== r.id))) { findings.push({ reason: 'Schlüsselkonflikt', game: r.gameId, keys: allowed.map(({ source, externalId }) => ({ source, externalId })) }); continue; }
    const id = mappedId ?? (isLocalId(r.id) ? ulid() : r.id);
    // A pair-specific block also applies to a proposed registered ID.
    const valid = allowed.map(({ source, externalId }) => ({ source, externalId })).filter(k => !forbidden(space, k.source, k.externalId, id));
    if (!valid.length) { findings.push({ reason: 'ohne Schlüssel', game: r.gameId }); continue; }
    if (!index.ids.has(id)) { const row = { id, game: r.gameId, kind: r.kind, createdAt: new Date().toISOString() }; data.registry.push(row); index.ids.set(id, row); }
    ids.set(r.id, id); claimed.set(id, r.id); byGame[r.gameId].push(r.id);
    for (const key of valid) {
      const token = keyToken(space, key.source, key.externalId); const existing = index.mappings.get(token);
      const mapping = existing ?? { id, game: r.gameId, keyspace: space, ...key, status: 'active' as const, since: '20000101.1' };
      if (!existing) { data.mappings.push(mapping); index.mappings.set(token, mapping); const group = index.byId.get(id) ?? []; group.push(mapping); index.byId.set(id, group); }
      // A stored local key cannot reactivate a historical register mapping.
      if (existing?.status !== 'former' && oneSources.has(key.source)) {
        const group = keyToken(space, key.source, id); const old = active.get(group);
        if (old && old.externalId !== key.externalId) old.status = 'former'; active.set(group, mapping);
      }
    }
  }

  phases.registerProposalMs += performance.now() - proposalStart;
  const exportStart = performance.now();
  const exported = new Set<string>();
  await mkdir(join(outDir, 'entries'), { recursive: true });
  const keyOnlySets = new Set<string>();
  for (const [game, localIds] of Object.entries(byGame)) {
    localIds.sort((a, b) => Number(setIds.has(b)) - Number(setIds.has(a)) || lexical(ids.get(a)!, ids.get(b)!));
    function* entries() {
      for (const localId of localIds) {
        const r = setIds.has(localId) ? { ...db.select().from(catalogSet).where(eq(catalogSet.id, localId)).get()!, kind: 'set' as const } : db.select().from(catalogItem).where(eq(catalogItem.id, localId)).get()!;
        const id = ids.get(r.id); if (!id) continue;
        const setId = 'setId' in r && r.setId ? ids.get(r.setId) : undefined;
        if ('setId' in r && r.setId && !setId) continue;
        const fields: PackageEntry['fields'] = {};
        for (const field of catalogFieldSchema.options.filter(f => f !== 'keys')) {
          const origin = r.fieldOrigin[field]; const value = (r as unknown as Record<string, unknown>)[field];
          if ((typeof value === 'string' && value.length || Array.isArray(value) && value.length) && origin && (origin === OWN_ORIGIN || sourceModules().some(s => s.id === origin && s.packageFields.includes(field)))) fields[field as keyof typeof fields] = { value: value as string | string[], origin };
        }
        const manifest = gameModules().find(g => g.manifest.id === r.gameId)!.manifest;
        // Per object by the origin of its keys (Spec Riftbound §2.2): Cardmarket sealed in a game with a keys-only catalog source keeps
        // its licensed fields. An object in a keys-only set stays keys-only, otherwise a fresh instance would hold it back without its set.
        const keySource = sourceModules().find(s => s.id === (r.fieldOrigin.keys ?? manifest.primarySource));
        const onlyKeys = (keySource?.packageFields.every(f => f === 'keys') ?? false) || Boolean(setId && keyOnlySets.has(setId));
        const keyOnly = onlyKeys || !fields.nameEn || r.kind === 'set' && !fields.code || r.kind === 'card' && (!fields.number || !fields.variants || !setId) || r.kind === 'sealed' && !('category' in r && r.category);
        const keys = (index.byId.get(id) ?? []).map(({ source, externalId, status }) => ({ source, externalId, status })).sort((a, b) => lexical(keyToken('', a.source, a.externalId), keyToken('', b.source, b.externalId)));
        const entry: PackageEntry = { id, kind: r.kind, keyOnly: Boolean(keyOnly), keys, fields: onlyKeys ? {} : fields, priceKeys: db.select().from(catalogPriceKey).where(eq(catalogPriceKey.itemId, r.id)).all().filter(p => allowedKey(p.source)).map(p => ({ variant: p.variant, source: p.source, externalId: p.externalId, field: p.field })).sort((a, b) => lexical(canonicalHash(a), canonicalHash(b))) };
        if (!onlyKeys && setId) entry.setId = setId;
        if (r.kind === 'card' && fields.number && !onlyKeys) entry.numberKey = String(fields.number.value).trim().toUpperCase();
        if (r.kind === 'card' && fields.variants && !onlyKeys) entry.variants = fields.variants.value as string[];
        if (r.kind === 'sealed' && r.category && !onlyKeys) entry.category = r.category;
        if (r.kind === 'set' && onlyKeys) keyOnlySets.add(id);
        packageEntrySchema.parse(entry); validateEntryRights(entry); exported.add(id); yield entry;
      }
    }
    await writeJsonl(join(outDir, 'entries', `${game}.jsonl`), entries());
  }
  const revocations: Revocation[] = data.revocations.map(r => ({ keyspace: r.keyspace, source: r.source, externalId: r.externalId, wrongId: r.wrongId })).sort((a, b) => lexical(canonicalHash(a), canonicalHash(b)));
  // Normalize order before hashing, independent of source or filesystem enumeration order.
  data.registry.sort((a, b) => lexical(a.id, b.id)); data.mappings.sort((a, b) => lexical(keyToken(a.keyspace, a.source, a.externalId), keyToken(b.keyspace, b.source, b.externalId)));
  validateCatalogData(data);
  await writeJsonl(join(outDir, 'ids.jsonl'), (function* () { for (const r of data.registry) yield { id: r.id, game: r.game, kind: r.kind, status: exported.has(r.id) ? 'active' : 'withheld' }; })());
  await writeJsonl(join(outDir, 'revocations.jsonl'), revocations);
  await writeJsonl(join(outDir, 'aliases.jsonl'), data.aliases.map(({ game: _game, ...alias }) => { void _game; return alias; }).sort((a, b) => lexical(a.oldId, b.oldId)));
  phases.exportMs += performance.now() - exportStart;
  return { data, games: selected, ids };
}
export async function buildPackage(opts: { games: string[]; dataDir: string; workDir: string; outDir: string; buildId?: string; publishedDir?: string; fetchImpl?: typeof fetch; deadlineMinutes?: number; now?: () => number; sleep?: (ms: number, signal: AbortSignal) => Promise<void> }) {
  if (opts.deadlineMinutes !== undefined && (!Number.isFinite(opts.deadlineMinutes) || opts.deadlineMinutes <= 0)) throw new Error('--deadline-minutes muss eine positive Zahl sein');
  const deadlineMs = opts.deadlineMinutes === undefined ? undefined : (opts.now ?? Date.now)() + opts.deadlineMinutes * 60_000;
  if (deadlineMs !== undefined && !Number.isFinite(deadlineMs)) throw new Error('--deadline-minutes ist zu groß');
  const phases: BuildPhases = { fetchMs: 0, reconcileMs: 0, exportMs: 0, registerProposalMs: 0 };
  const dataDir = resolve(opts.dataDir); const workDir = resolve(opts.workDir); const outDir = resolve(opts.outDir);
  await mkdir(workDir, { recursive: true }); await mkdir(outDir, { recursive: true });
  const licensed = await readCatalogData(dataDir); const baseDataHash = catalogDataHash(licensed); const originalIds = new Set(licensed.registry.map(r => r.id));
  licensed.mappings = licensed.mappings.filter(m => allowedKey(m.source)); licensed.revocations = licensed.revocations.filter(m => allowedKey(m.source)); licensed.blocked = licensed.blocked.filter(m => allowedKey(m.source));
  validateCatalogData(licensed); const recoverStart = performance.now(); await recoverRegister(workDir, licensed, opts.games); phases.reconcileMs += performance.now() - recoverStart;
  const current = await currentGeneration(workDir); const gens = (await readdir(workDir)).filter(f => /^gen-\d+$/.test(f));
  const n = Math.max(0, ...gens.map(g => Number(g.slice(4)))) + 1; const generation = `gen-${n}`;
  for (const g of gens) if (g !== current && g !== `gen-${Number(current?.slice(4)) - 1}`) await rm(join(workDir, g), { recursive: true, force: true });
  const dir = join(workDir, generation); await mkdir(dir);
  if (current) await backupDatabase(join(workDir, current, 'packbinder.sqlite'), join(dir, 'packbinder.sqlite'));
  const unavailableRecords: (ApplyResult['unavailableRecords'][number] & { game: string })[] = [];
  const oldReport = await maybeJson<{ findings: Finding[] }>(join(workDir, 'report.json'));
  const db = await initialize(dir, opts.games); const budget = createCatalogBudget({ deadlineMs, now: opts.now, sleep: opts.sleep }); const findings: Finding[] = []; let built: Awaited<ReturnType<typeof exportEntries>>;
  try {
    const applyStart = performance.now(); findings.push(...await applyCatalogRegister(db, licensed)); phases.reconcileMs += performance.now() - applyStart;
    const delivered = observeDelivered(db);
    for (const gameId of opts.games) {
      const result = await syncGame({ dataDir: dir, gameId, version: '0.1.0', signal: new AbortController().signal, cacheDir: join(workDir, 'cache'), fetchImpl: opts.fetchImpl, onRecord: record => delivered.record(gameId, record), timings: phases, budget });
      findings.push(...result.ambiguousKeys.map(key => ({ reason: 'Schlüssel mehrdeutig', game: gameId, ...key })));
      unavailableRecords.push(...result.unavailableRecords.map(record => ({ game: gameId, ...record })));
    }
    const aliasStart = performance.now(); findings.push(...applyCatalogAliases(db, licensed).findings); phases.reconcileMs += performance.now() - aliasStart;
    const exportedGames = db.select({ id: catalogGame.id }).from(catalogGame).all().map(g => g.id);
    const published = opts.publishedDir ? await maybeJson<PackageManifest>(join(opts.publishedDir, 'manifest.json')) : publishedFromGit(dataDir);
    for (const game of Object.keys(published?.games ?? {})) if (!exportedGames.includes(game)) throw new Error(`Veröffentlichtes Spiel fehlt im Export: ${game}; Bau-Instanz wiederherstellen oder dieses Spiel ebenfalls abgleichen`);
    built = await exportEntries(db, licensed, exportedGames, findings, delivered.observations, outDir, phases);
    for (const c of db.select().from(catalogCandidate).where(eq(catalogCandidate.status, 'open')).all()) {
      const parsed = catalogRecordSchema.safeParse(c.record); const r = parsed.success ? parsed.data : undefined;
      findings.push({ reason: c.reason, game: c.gameId, keys: r && ('sourceKeys' in r ? r.sourceKeys : 'keys' in r ? r.keys : []).filter(k => allowedKey(k.source)) });
    }
    const registeredId = (id: string) => {
      for (let step = 0; step < 5; step++) {
        const next = db.select({ id: catalogAlias.newId }).from(catalogAlias).where(eq(catalogAlias.oldId, id)).get()?.id;
        if (!next) break; id = next;
      }
      return built.ids.get(id) ?? id;
    };
    const normalize = (f: Finding): Finding => ({ ...f, ...(f.ownerId ? { ownerId: registeredId(f.ownerId) } : {}), ...(f.itemId ? { itemId: registeredId(f.itemId) } : {}) });
    const refreshed = new Set([...delivered.refreshedItems].map(registeredId));
    // A skipped card has not resolved its previous ambiguity. Replace findings
    // only when that card was delivered again; use registered IDs even on build 1.
    const retained = (oldReport?.findings ?? []).filter(f => f.reason === 'Schlüssel mehrdeutig' && f.source && allowedKey(f.source)).map(normalize)
      .filter(f => f.itemId && !refreshed.has(f.itemId));
    const merged = [...new Map([...retained, ...findings.map(normalize)].map(f => [canonicalJson(f), f])).entries()].sort(([a], [b]) => lexical(a, b)).map(([, f]) => f);
    findings.splice(0, findings.length, ...merged);
  } finally { budget.dispose(); await closeDatabase(db); }
  const published = opts.publishedDir ? await maybeJson<PackageManifest>(join(opts.publishedDir, 'manifest.json')) : publishedFromGit(dataDir);
  const license = await readFile(resolve('catalog/LICENSE-DATA.md'), 'utf8');
  const contentHash = await hashPayload(outDir, built.games, license);
  const version = nextVersion(published?.version);
  for (const m of built.data.mappings) if (m.since === '20000101.1') m.since = version;
  const dataHash = catalogDataHash(built.data);
  const oldFindings = new Set((oldReport?.findings ?? []).map(canonicalHash));
  const status: Status = { packageChanged: contentHash !== published?.contentHash, registerChanged: baseDataHash !== dataHash, newFindings: findings.some(f => !['ohne Schlüssel', 'Schlüssel mehrdeutig'].includes(f.reason) && !oldFindings.has(canonicalHash(f))) };
  await pipeline(Readable.from(payloadParts(outDir, built.games)), createWriteStream(join(outDir, 'payload.json')));
  const proposalStart = performance.now();
  await writeCatalogData(join(outDir, 'register-changes'), built.data);
  phases.registerProposalMs += performance.now() - proposalStart;
  for (const key of Object.keys(phases) as (keyof BuildPhases)[]) phases[key] = Math.round(phases[key]);
  const report = { phases, newIds: built.data.registry.filter(r => !originalIds.has(r.id)).map(r => r.id), findings, ambiguousKeys: findings.filter(f => f.reason === 'Schlüssel mehrdeutig').length, skipped: { unavailable: unavailableRecords.length }, unavailableRecords, budget: budget.report(), maxRSS: process.resourceUsage().maxRSS };
  await atomicJson(join(outDir, 'report.json'), report); await atomicJson(join(outDir, 'status.json'), status);
  const meta: BuildMeta = { generation, buildId: opts.buildId, outDir, dataDir, workDir, dataHash, baseDataHash, contentHash, publishedVersion: published?.version, version, games: opts.games, exportedGames: built.games };
  await atomicJson(join(outDir, 'build.json'), meta); await atomicJson(join(workDir, 'pending.json'), meta);
  return { contentHash, status, report, version };
}
export async function applyRegisterChanges(opts: { dataDir: string; outDir: string }): Promise<void> {
  const meta = await maybeJson<BuildMeta>(join(opts.outDir, 'build.json')); if (!meta || resolve(opts.dataDir) !== meta.dataDir) throw new Error('Register-Pfad widerspricht Bau');
  const current = catalogDataHash(await readCatalogData(opts.dataDir));
  if (current !== meta.baseDataHash && current !== meta.dataHash) throw new Error('Register seit build geändert');
  const data = await readCatalogData(join(opts.outDir, 'register-changes')); validateCatalogData(data);
  if (catalogDataHash(data) !== meta.dataHash) throw new Error('Register-Änderungen beschädigt');
  await writeCatalogData(opts.dataDir, data);
  const db = await initialize(join(meta.workDir, meta.generation), meta.games);
  try { await applyCatalogRegister(db, data); } finally { await closeDatabase(db); }
}
export async function activateGeneration(opts: { workDir: string; dataDir?: string }): Promise<void> {
  const meta = await maybeJson<BuildMeta>(join(opts.workDir, 'pending.json')); if (!meta) throw new Error('Keine Generation vorbereitet');
  if (!/^gen-\d+$/.test(meta.generation) || meta.workDir !== resolve(opts.workDir)) throw new Error('Ungültige Generation');
  const data = await readCatalogData(meta.dataDir); validateCatalogData(data);
  if (catalogDataHash(data) !== meta.dataHash) throw new Error('Register noch nicht angewandt');
  const target = join(opts.workDir, 'current.tmp'); await rm(target, { force: true }); await symlink(meta.generation, target); await rename(target, join(opts.workDir, 'current'));
  await recoverRegister(opts.workDir, data, meta.games);
  const report = JSON.parse(await readFile(join(meta.outDir, 'report.json'), 'utf8'));
  await atomicJson(join(meta.outDir, 'report.json'), { ...report, activateMaxRSS: process.resourceUsage().maxRSS });
  await copyFile(join(meta.outDir, 'report.json'), join(opts.workDir, 'report.json'));
}
async function writeJsonl(file: string, rows: Iterable<unknown>) {
  await pipeline(Readable.from((function* () { for (const row of rows) yield canonicalJson(row) + '\n'; })()), createWriteStream(file));
}
async function* lines(file: string) {
  const handle = await open(file);
  try { for await (const line of handle.readLines()) if (line.trim()) yield line; }
  finally { await handle.close(); }
}
// Keep the old canonical content hash and the diagnostic payload.json format,
// while both are assembled from bounded JSONL streams.
async function* payloadParts(outDir: string, games: string[], license?: string) {
  async function* array(file: string) {
    yield '['; let comma = false;
    for await (const line of lines(file)) { if (comma) yield ','; comma = true; yield line; }
    yield ']';
  }
  yield '{';
  if ((await stat(join(outDir, 'aliases.jsonl'))).size) { yield '"aliases":'; yield* array(join(outDir, 'aliases.jsonl')); yield ','; }
  yield '"directory":'; yield* array(join(outDir, 'ids.jsonl')); yield ',"entries":{';
  let comma = false;
  for (const game of [...games].sort((a, b) => a.localeCompare(b))) {
    if (comma) yield ','; comma = true; yield JSON.stringify(game) + ':';
    yield* array(join(outDir, 'entries', `${game}.jsonl`));
  }
  yield '}';
  if (license !== undefined) yield ',"license":' + JSON.stringify(license);
  yield ',"revocations":'; yield* array(join(outDir, 'revocations.jsonl'));
  yield '}';
}
async function hashPayload(outDir: string, games: string[], license: string) {
  const hash = createHash('sha256');
  for await (const part of payloadParts(outDir, games, license)) hash.update(part);
  return hash.digest('hex');
}
/**
 * `dataDir`: eigener Checkout desselben Daten-Commits, wenn `seal` nicht unter dem Pfad des Baus läuft (Seal-Job ohne Container, Plan M6 R5.4).
 * `expect`: Bau-Identität und `contentHash`, die der Bau-Job weitergibt; dann muss auch `dataDir` auf `dataCommit` stehen. So signiert
 * ein wiederholter Seal nie den Bau eines anderen Laufs.
 */
export async function sealPackage(opts: { outDir: string; version: string; dataCommit: string; signingKeyFile: string; dataDir?: string; expect?: { buildId: string; contentHash: string } }): Promise<void> {
  const meta = await maybeJson<BuildMeta>(join(opts.outDir, 'build.json')); if (!meta) throw new Error('Bau fehlt'); versionSchema.parse(opts.version);
  const dataDir = opts.dataDir ? resolve(opts.dataDir) : meta.dataDir;
  if (opts.expect) {
    if (meta.buildId !== opts.expect.buildId) throw new Error(`Bau-Identität widerspricht Übergabe: erwartet ${opts.expect.buildId}, Bau ${meta.buildId ?? 'ohne'}`);
    if (meta.contentHash !== opts.expect.contentHash) throw new Error('contentHash widerspricht Übergabe');
    const head = execFileSync('git', ['-C', dataDir, 'rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    if (head !== opts.dataCommit) throw new Error('Daten-Commit widerspricht Checkout');
  }
  const published = publishedFromGit(dataDir); const previous = published?.version && (!meta.publishedVersion || compareVersion(published.version, meta.publishedVersion) > 0) ? published.version : meta.publishedVersion;
  if (previous && compareVersion(opts.version, previous) <= 0) throw new Error('Version nicht neuer als veröffentlicht');
  const data = await readCatalogData(dataDir); if (catalogDataHash(data) !== meta.dataHash) throw new Error('Register vor seal nicht angewandt');
  const ids = new Set<string>(); const directoryIds = new Set<string>();
  // Validate duplicates before creating any signature, without parsing a full payload.
  for await (const line of lines(join(opts.outDir, 'ids.jsonl'))) { const entry = directoryEntrySchema.parse(JSON.parse(line)); if (directoryIds.has(entry.id)) throw new Error('Doppelte ID im ID-Verzeichnis'); directoryIds.add(entry.id); }
  const games: PackageManifest['games'] = {}; const files: string[] = [];
  for (const game of meta.exportedGames) {
    const info = { file: `${game}.jsonl.gz`, sets: 0, items: 0, keyOnly: 0 };
    for await (const line of lines(join(opts.outDir, 'entries', `${game}.jsonl`))) {
      const entry = packageEntrySchema.parse(JSON.parse(line)); validateEntryRights(entry);
      if (ids.has(entry.id)) throw new Error('Doppelte ID im Paketinhalt'); ids.add(entry.id);
      if (entry.kind === 'set') info.sets++; else info.items++;
      if (entry.keyOnly) info.keyOnly++;
    }
    games[game] = info;
  }
  const license = await readFile(resolve('catalog/LICENSE-DATA.md'), 'utf8');
  if (await hashPayload(opts.outDir, meta.exportedGames, license) !== meta.contentHash) throw new Error('Paketinhalt seit build geändert');
  const dir = join(opts.outDir, 'package'); await mkdir(join(dir, 'licenses'), { recursive: true });
  for (const [game, info] of Object.entries(games)) {
    await pipeline(createReadStream(join(opts.outDir, 'entries', `${game}.jsonl`)), createGzip({ level: 9 }), createWriteStream(join(dir, info.file))); files.push(info.file);
  }
  for (const name of ['ids', 'revocations']) {
    const file = `${name}.jsonl.gz`;
    await pipeline(createReadStream(join(opts.outDir, `${name}.jsonl`)), createGzip({ level: 9 }), createWriteStream(join(dir, file))); files.push(file);
  }
  if (data.aliases.length) {
    await pipeline(createReadStream(join(opts.outDir, 'aliases.jsonl')), createGzip({ level: 9 }), createWriteStream(join(dir, 'aliases.jsonl.gz'))); files.push('aliases.jsonl.gz');
  }
  await copyFile(resolve('catalog/LICENSE-DATA.md'), join(dir, 'LICENSE-DATA.md')); files.push('LICENSE-DATA.md');
  // Source-owned MIT notices live alongside their modules; no source identifiers in the core.
  for (const source of sourceModules().filter(s => s.license === 'MIT')) {
    const file = `licenses/${source.id}.txt`;
    await copyFile(resolve(`modules/sources/${source.id}/LICENSE.txt`), join(dir, file)); files.push(file);
  }
  const manifest = manifestSchema.parse({ format: 1, version: opts.version, createdAt: new Date().toISOString(), dataCommit: opts.dataCommit, games, fields: Object.fromEntries(sourceModules().map(s => [s.id, s.packageFields])), contentHash: meta.contentHash });
  await atomicJson(join(dir, 'manifest.json'), manifest); files.push('manifest.json');
  await atomicJson(join(dir, 'index.json'), { version: opts.version, files: [...files] }); files.push('index.json');
  let sums = '';
  for (const file of files.sort(lexical)) { const hash = createHash('sha256'); for await (const bytes of createReadStream(join(dir, file))) hash.update(bytes); sums += `${hash.digest('hex')}  ${file}\n`; }
  await writeFile(join(dir, 'SHA256SUMS'), sums);
  await writeFile(join(dir, 'SHA256SUMS.sig'), sign(null, Buffer.from(sums), await readFile(opts.signingKeyFile)));
}
