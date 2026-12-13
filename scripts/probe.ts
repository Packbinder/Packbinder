import { expansions as cyberpunkExpansions } from '../modules/games/cyberpunk/expansions';
import { expansions as riftboundExpansions } from '../modules/games/riftbound/expansions';
// One-set live probe through the real HTTP route and built worker. Never enables a production catalog.
import { probePrices } from './probe-prices';
import { mkdtemp, writeFile, readFile, rm, mkdir, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { randomBytes } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { startRuntime, stopRuntime } from '../src/core/runtime';
import { signUpServer } from '../src/core/auth/policy';
import { formScope } from '../src/core/auth/form-scope';
import { SCOPE_HEADER } from '../src/app/_lib/scope-header';
import { setGameEnabled } from '../src/core/catalog/admin';
import { openDatabase, closeDatabase } from '../src/core/db/client';
import { catalogSet, catalogItem, catalogCandidate } from '../src/core/db/schema/catalog';
import { user } from '../src/core/db/schema/auth';
import { eq } from 'drizzle-orm';
async function main() {
  const gameId = process.argv[2]; const setId = process.argv[3];
  if (setId === 'prices') { await probePrices(gameId, process.argv[4] ?? '/tmp/packbinder-price-probe.json'); return; }
  if (!['pokemon', 'one-piece', 'riftbound', 'magic', 'lorcana', 'cyberpunk', 'yugioh', 'digimon', 'vanguard'].includes(gameId) || !setId || (gameId === 'vanguard' && setId !== 'list')) throw Error('Usage: scripts/probe.ts <pokemon|one-piece|riftbound|magic|lorcana|cyberpunk|yugioh|digimon> <set> | vanguard list [output.json] [m3a.sqlite]');
  const output = process.argv[4] ?? '/tmp/packbinder-probe.json'; const m3a = process.argv[5];
  const folder = await mkdtemp(join(tmpdir(), 'packbinder-pokemon-probe-')); let child: ReturnType<typeof spawn> | undefined;
  const dataDir = join(folder, 'data'); const TEST_PASSWORD = randomBytes(18).toString('base64url');
  try {
    let before: { sets: string[]; items: string[]; candidates: number } | undefined;
    if (m3a) {
      await mkdir(dataDir, { recursive: true }); await copyFile(m3a, join(dataDir, 'packbinder.sqlite'));
      const db = await openDatabase(dataDir);
      try { before = { sets: db.select({ id: catalogSet.id }).from(catalogSet).all().map(s => s.id).sort(), items: db.select({ id: catalogItem.id }).from(catalogItem).all().map(i => i.id).sort(), candidates: db.select().from(catalogCandidate).all().length }; } finally { await closeDatabase(db); }
    }
    const socket = createServer(); socket.listen(0, '127.0.0.1'); await once(socket, 'listening'); const port = (socket.address() as { port: number }).port; await new Promise<void>(r => socket.close(() => r()));
    const base = `http://localhost:${port}`;
    const env = { DATA_DIR: dataDir, MIGRATIONS_DIR: resolve('drizzle'), CATALOG_UPDATE: 'false', CATALOG_URL: 'off', REGISTRATION_OPEN: 'true', BASE_URL: base, PORT: String(port), WORKER_DIR: resolve('.next/standalone/dist/worker') };
    const rt = await startRuntime(env);
    if (before) {
      assert.deepEqual(rt.db.select({ id: catalogSet.id }).from(catalogSet).all().map(s => s.id).sort(), before.sets);
      assert.deepEqual(rt.db.select({ id: catalogItem.id }).from(catalogItem).all().map(i => i.id).sort(), before.items);
    }
    const email = `probe-${randomBytes(6).toString('hex')}@example.test`;
    const account = await signUpServer({ email, password: TEST_PASSWORD, name: 'Probe', country: 'DE' });
    // Disposable instance only: the new synthetic probe account can administer the copied fixture.
    rt.db.update(user).set({ role: 'admin' }).where(eq(user.id, account.user.id)).run();
    await setGameEnabled({ userId: account.user.id, role: 'admin' }, gameId, true);
    // Kontokennung wie auf der Verwaltungsseite; der Server liest dasselbe Geheimnis aus dem Datenordner.
    const scope = await formScope(account.user.id); await stopRuntime();
    const preload = join(folder, 'limit-source.mjs'); const metrics = join(folder, 'metrics.json'); const memory = join(folder, 'worker-memory.json');
    // Only the disposable probe changes response scope. No game-specific flag is added to the app.
    await writeFile(preload, `
import { writeFileSync } from 'node:fs';
import { isMainThread } from 'node:worker_threads';
if (!isMainThread) {
  let heapPeak = 0; let externalPeak = 0;
  const sample = () => { const m = process.memoryUsage(); heapPeak = Math.max(heapPeak, m.heapUsed); externalPeak = Math.max(externalPeak, m.external); };
  const timer = setInterval(sample, 10); timer.unref(); sample();
  process.once('exit', () => { sample(); writeFileSync(process.env.PACKBINDER_PROBE_MEMORY, JSON.stringify({ processMaxRSSKiB: process.resourceUsage().maxRSS, workerHeapPeakBytes: heapPeak, workerExternalPeakBytes: externalPeak, rssIncludesServer: true, sampleIntervalMs: 10 })); });
}
const original = globalThis.fetch; const ids = new Set(); const expansions = new Set(); const calls = []; let gallery;
globalThis.fetch = async function(input, options) {
  const url = new URL(String(input));
  // Riot gallery: the probe reads every page once (1 s apart, like the module) and serves only the probe set, paged like the source.
  if (url.hostname === 'content.publishing.riotgames.com') {
    if (!gallery) {
      gallery = [];
      for (let from = 0, total = 1, limit = Number(url.searchParams.get('limit')); from < total; from += limit) {
        if (from) await new Promise(r => setTimeout(r, 1000));
        const page = new URL(url); page.searchParams.set('from', String(from)); const r = await original(page, options);
        if (!r.ok) return r; const body = await r.json(); calls.push({ host: url.hostname, path: url.pathname });
        total = body.metadata.totalItems; gallery.push(...body.data.filter(p => p.set?.value?.id === process.env.PACKBINDER_PROBE_SET));
      }
    }
    const from = Number(url.searchParams.get('from')); const limit = Number(url.searchParams.get('limit'));
    return new Response(JSON.stringify({ data: gallery.slice(from, from + limit), metadata: { from, limit, totalItems: gallery.length } }), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  const response = await original(input, options);
  if (!response.ok || !['api.tcgdex.net','downloads.s3.cardmarket.com','mtgjson.com','lorcanajson.org','api.netdeck.gg'].includes(url.hostname)) return response;
  let data = await response.json(); calls.push({ host: url.hostname, path: url.pathname });
  if (url.hostname === 'api.tcgdex.net') {
    if (/\\/sets$/.test(url.pathname)) data = data.filter(row => row.id === process.env.PACKBINDER_PROBE_SET);
    if (url.pathname.includes('/cards/')) {
      if (data.thirdParty?.cardmarket) ids.add(data.thirdParty.cardmarket);
      for (const v of data.variants_detailed ?? []) if (v.thirdParty?.cardmarket) ids.add(v.thirdParty.cardmarket);
    }
  } else if (url.hostname === 'api.netdeck.gg') {
    data.items = data.items.map(c => ({ ...c, printings: c.printings.filter(p => p.set.code === process.env.PACKBINDER_PROBE_SET) }));
  } else if (url.hostname === 'lorcanajson.org') {
    data.cards = data.cards.filter(row => row.setCode === process.env.PACKBINDER_PROBE_SET);
    if (data.sets) data.sets = Object.fromEntries(Object.entries(data.sets).filter(([code]) => code === process.env.PACKBINDER_PROBE_SET));
    if (url.pathname.includes('/en/')) for (const card of data.cards) if (card.externalLinks?.cardmarketId) ids.add(card.externalLinks.cardmarketId);
  } else if (url.hostname === 'mtgjson.com' && url.pathname.endsWith('/SetList.json')) {
    data.data = data.data.filter(row => row.code === process.env.PACKBINDER_PROBE_SET);
  } else if ((['cyberpunk', 'yugioh', 'one-piece', 'digimon'].includes(process.env.PACKBINDER_PROBE_GAME) && url.pathname.includes('products_')) || (process.env.PACKBINDER_PROBE_GAME === 'riftbound' && url.pathname.includes('products_singles_'))) {
    const expansionIds = JSON.parse(process.env.PACKBINDER_PROBE_EXPANSIONS);
    data.products = data.products.filter(p => expansionIds.includes(String(p.idExpansion)));
  } else if (['pokemon', 'lorcana'].includes(process.env.PACKBINDER_PROBE_GAME) && url.pathname.includes('products_singles_')) {
    data.products = data.products.filter(p => ids.has(p.idProduct));
    for (const p of data.products) expansions.add(p.idExpansion);
  } else if (['pokemon', 'lorcana'].includes(process.env.PACKBINDER_PROBE_GAME) && url.pathname.includes('products_nonsingles_')) data.products = data.products.filter(p => expansions.has(p.idExpansion));
  writeFileSync(process.env.PACKBINDER_PROBE_METRICS, JSON.stringify({ calls, expansionCount: expansions.size, mappedProductCount: ids.size }));
  const headers = new Headers(response.headers); headers.delete('content-length'); headers.delete('content-encoding');
  return new Response(JSON.stringify(data), { status: response.status, headers });
};
`);
    child = spawn(process.execPath, ['--import', pathToFileURL(preload).href, resolve('.next/standalone/server.js')], { env: { ...process.env, ...env, HOSTNAME: '127.0.0.1', PACKBINDER_PROBE_GAME: gameId, PACKBINDER_PROBE_EXPANSIONS: JSON.stringify(['yugioh', 'one-piece', 'digimon'].includes(gameId) ? [setId] : Object.entries(gameId === 'riftbound' ? riftboundExpansions : cyberpunkExpansions).filter(([, code]) => code === setId).map(([id]) => id)), PACKBINDER_PROBE_SET: setId, PACKBINDER_PROBE_METRICS: metrics, PACKBINDER_PROBE_MEMORY: memory }, stdio: ['ignore', 'pipe', 'pipe'] });
    let logs = ''; child.stdout!.on('data', d => { logs += d; }); child.stderr!.on('data', d => { logs += d; });
    for (let n = 0; n < 200; n++) {
      if (child.exitCode !== null) throw Error(`Probe server exited: ${logs}`);
      try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* server starting */ }
      if (n === 199) throw Error('Probe server timeout'); await setTimeout(100);
    }
    const login = await fetch(`${base}/api/auth/sign-in/email`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ email, password: TEST_PASSWORD }) });
    assert.equal(login.status, 200); const cookie = login.headers.getSetCookie().map(v => v.split(';')[0]).join('; ');
    const started = performance.now();
    const response = await fetch(`${base}/api/admin/catalog/sync`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base, cookie, [SCOPE_HEADER]: scope }, body: JSON.stringify({ gameId }) });
    const body = await response.json(); assert.equal(response.status, 200, JSON.stringify(body));
    const db = await openDatabase(dataDir);
    let result;
    try {
      const after = { sets: db.select({ id: catalogSet.id }).from(catalogSet).all().map(s => s.id).sort(), items: db.select({ id: catalogItem.id }).from(catalogItem).all().map(i => i.id).sort() };
      if (before) { assert.deepEqual(after.sets, before.sets); assert.deepEqual(after.items, before.items); assert.equal(body.result.candidates.created, 0); }
      result = { migration: before ? { previousSets: before.sets.length, previousItems: before.items.length, setIdsEqual: true, itemIdsEqual: true, newCandidates: body.result.candidates.created } : null, recordedAt: new Date().toISOString(), game: gameId, set: setId, httpStatus: response.status, elapsedMs: Math.round(performance.now() - started), result: body.result,
        database: { sets: db.select().from(catalogSet).all().length, cards: db.select().from(catalogItem).where(eq(catalogItem.kind, 'card')).all().length, sealed: db.select().from(catalogItem).where(eq(catalogItem.kind, 'sealed')).all().length, candidates: db.select().from(catalogCandidate).all().map(c => ({ reason: c.reason, status: c.status })) },
        requests: JSON.parse(await readFile(metrics, 'utf8')), workerMemory: JSON.parse(await readFile(memory, 'utf8')), scope: 'Disposable preload filters Pokémon/Magic/Lorcana/Cyberpunk/Yu-Gi-Oh/One Piece/Digimon/Riftbound to one set (Riftbound sealed stays complete; One Piece reads all of punk-records, Digimon all of digimoncard.io; Vanguard loads its whole sealed list); the app route, fetcher and bundled worker remain unchanged.' };
    } finally { await closeDatabase(db); }
    assert.equal(result.database.sets, gameId === 'vanguard' ? 0 : 1); await writeFile(output, JSON.stringify(result, null, 2) + '\n');
    console.log(JSON.stringify({ output, set: setId, httpStatus: response.status, result: body.result, database: { ...result.database, candidates: result.database.candidates.length } }));
  } finally {
    await stopRuntime();
    if (child && child.exitCode === null) { const exited = once(child, 'exit'); child.kill('SIGTERM'); await exited; }
    await rm(folder, { recursive: true, force: true });
  }
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
