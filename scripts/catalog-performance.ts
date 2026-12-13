// Reproducible, serial comparison against a Git baseline. Only synthetic data or
// an explicitly supplied signed catalog package; never opens an application DB.
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, symlink, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { parseArgs } from 'node:util';
import { transform } from 'esbuild';
import { openDatabase, closeDatabase, type Db } from '../src/core/db/client';
import { runMigrations } from '../src/core/db/migrate';
import { gameModules } from '../src/core/modules/games';
import { catalogGame } from '../src/core/db/schema/catalog';
import * as importer from '../src/core/catalog/package-import';
import * as register from '../src/core/catalog/catalog-data';
import * as builder from '../src/core/catalog/package-build';
import * as verifier from '../src/core/catalog/package-verify';
import { packageRows, testPackage, testKeys } from '../tests/helpers/catalog-package';
const { values } = parseArgs({ options: { mode: { type: 'string' }, baseline: { type: 'string' }, package: { type: 'string' }, out: { type: 'string' }, games: { type: 'string' }, size: { type: 'string' }, 'only-after': { type: 'boolean' } } });
const root = resolve('.');
const id = (n: number) => `01K8${String(n).padStart(22, '0')}`;
function snapshot(db: Db) {
  const hashes: Record<string, { count: number; hash: string }> = {};
  for (const { name } of db.$client.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'catalog_%' ORDER BY name").all() as { name: string }[]) {
    const rows = (db.$client.prepare(`SELECT * FROM "${name}"`).all() as Record<string, unknown>[]).map(row => JSON.stringify(Object.fromEntries(Object.entries(row).map(([key, value]) => [key, ['created_at', 'updated_at', 'started_at', 'finished_at', 'first_seen', 'last_seen', 'resolved_at'].includes(key) && value !== null ? '<timestamp>' : value])))).sort();
    hashes[name] = { count: rows.length, hash: createHash('sha256').update(rows.join('\n')).digest('hex') };
  }
  return hashes;
}
async function baseline(ref: string) {
  const folder = resolve('node_modules/.cache'); await mkdir(folder, { recursive: true });
  const dir = await mkdtemp(join(folder, 'catalog-performance-'));
  const names = ['package-import', 'package-verify', 'catalog-data', 'package-build'];
  for (const name of names) {
    let source = execFileSync('git', ['show', `${ref}:src/core/catalog/${name}.ts`], { encoding: 'utf8' });
    if (name === 'package-build') {
      source = source.replace('let built: Awaited', 'let exportMs = 0; let built: Awaited').replace('    built = await exportEntries', '    const exportStart = performance.now();\n    built = await exportEntries').replace('delivered.observations, outDir);', 'delivered.observations, outDir); exportMs = performance.now() - exportStart;').replace('const report = { newIds:', 'const report = { exportMs, newIds:');
    }
    source = source.replace(/from '([^']+)'/g, (whole, path: string) => {
      if (!path.startsWith('.')) return whole;
      const target = resolve(root, 'src/core/catalog', path);
      const sibling = names.find(n => target === resolve(root, 'src/core/catalog', n));
      return `from '${sibling ? join(dir, `${sibling}.mjs`) : target}'`;
    });
    await writeFile(join(dir, `${name}.mjs`), (await transform(source, { loader: 'ts', format: 'esm', target: 'node24' })).code);
  }
  return {
    importer: await import(pathToFileURL(join(dir, 'package-import.mjs')).href) as typeof importer,
    register: await import(pathToFileURL(join(dir, 'catalog-data.mjs')).href) as typeof register,
    builder: await import(pathToFileURL(join(dir, 'package-build.mjs')).href) as typeof builder,
    verifier: await import(pathToFileURL(join(dir, 'package-verify.mjs')).href) as typeof verifier,
  };
}
async function database(dir: string) { await mkdir(dir, { recursive: true }); const db = await openDatabase(dir); await runMigrations(db, { migrationsDir: resolve('drizzle') }); return db; }
async function accountWriter(dir: string) {
  const worker = new Worker(`
    const { parentPort, workerData } = require('node:worker_threads');
    const Database = require(workerData.binding); const db = new Database(workerData.file);
    db.pragma('busy_timeout=5000');
    const update=db.prepare("UPDATE user SET updated_at=? WHERE id='synthetic-writer'");
    const write=db.transaction(()=>update.run(Date.now())); const times=[]; let busy=0;
    const timer=setInterval(()=>{ const t=performance.now(); try { write.immediate(); } catch(e) { if(e.code==='SQLITE_BUSY') busy++; else throw e; } finally { times.push(performance.now()-t); } },2);
    parentPort.on('message',()=>{clearInterval(timer); db.close(); parentPort.postMessage({samples:times.length,busy,maxMs:Math.max(0,...times),p95Ms:times.sort((a,b)=>a-b)[Math.floor(times.length*.95)]??0});parentPort.close();});
    parentPort.postMessage('ready');`, { eval: true, workerData: { binding: createRequire(resolve('package.json')).resolve('better-sqlite3'), file: join(dir, 'packbinder.sqlite') } });
  let workerError: Error | undefined; worker.on('error', error => { workerError = error; });
  await new Promise<void>((done, fail) => { worker.once('message', () => done()); worker.once('error', fail); });
  return async () => { if (workerError) throw workerError; const result = new Promise<unknown>((done, fail) => { worker.once('message', done); worker.once('error', fail); }); worker.postMessage('stop'); return result; };
}
async function main() {
  if (!values.out || !values.baseline || !['import', 'activation', 'build'].includes(values.mode ?? '')) throw new Error('--mode import|activation|build --baseline <ref> --out <new-directory>');
  // Refuse reuse: no measurement ever mutates or overwrites an existing DB.
  const out = resolve(values.out); await mkdir(out);
  const old = await baseline(values.baseline); const implementations = [...(values['only-after'] ? [] : [{ name: 'before', ...old }]), { name: 'after', importer, register, builder, verifier }];
  const results: Record<string, unknown>[] = [];
  if (values.mode === 'import') {
    let packageDir = values.package ? resolve(values.package) : join(out, 'synthetic-package');
    if (!values.package) {
      process.env.PACKBINDER_TEST_MODULES = '1'; const first = packageRows();
      const second = structuredClone(first).map((e, n) => ({ ...e, id: id(n + 10), ...(e.setId ? { setId: id(10) } : {}), keys: e.keys.map(k => ({ ...k, externalId: `second-${k.externalId}` })), ...(e.kind === 'set' ? { fields: { ...e.fields, code: { value: 'SECOND', origin: 'demo-source' } } } : {}) }));
      packageDir = await testPackage(packageDir, { games: { 'demo-game': first, 'other-game': second } });
    }
    const manifest = JSON.parse(await readFile(join(packageDir, 'manifest.json'), 'utf8'));
    const games: string[] = values.games?.split(',') ?? Object.keys(manifest.games);
    const keysDir = values.package ? resolve('catalog/keys') : testKeys;
    for (const impl of implementations) {
      const dir = join(out, impl.name); const db = await database(dir);
      for (const game of games) db.insert(catalogGame).values({ id: game, kind: gameModules().find(m => m.manifest.id === game)?.manifest.kind ?? 'full', enabled: true, updatedAt: 'fixed' }).run();
      db.$client.prepare("INSERT INTO user(id,name,email,country,updated_at) VALUES ('synthetic-writer','Synthetic','writer@example.test','DE',0)").run();
      let transactions = 0; let maxTransactionMs = 0; const transaction = db.$client.transaction.bind(db.$client);
      db.$client.transaction = ((fn: (...args: unknown[]) => unknown) => transaction((...args: unknown[]) => {
        transactions++; const start = performance.now(); try { return fn(...args); } finally { maxTransactionMs = Math.max(maxTransactionMs, performance.now() - start); }
      })) as typeof transaction;
      const stop = await accountWriter(dir); const start = performance.now();
      try { await impl.importer.importPackage(db, packageDir, { games, keysDir, signal: new AbortController().signal }); }
      finally { results.push({ implementation: impl.name, writer: await stop() }); }
      const elapsedMs = performance.now() - start; const hashes = snapshot(db); const repeat = performance.now();
      await impl.importer.importPackage(db, packageDir, { games, keysDir, signal: new AbortController().signal });
      const repeatMs = performance.now() - repeat; const verification = performance.now();
      const checked = await impl.verifier.verifyPackage(packageDir, keysDir, undefined, games); const verifyMs = performance.now() - verification; await checked.cleanup();
      Object.assign(results.at(-1)!, { games, elapsedMs, repeatMs, verifyMs, transactions, maxTransactionMs, hashes }); await closeDatabase(db);
    }
  } else {
    process.env.PACKBINDER_TEST_MODULES = '1'; const size = Number(values.size ?? (values.mode === 'build' ? 134388 : 105116));
    if (!Number.isSafeInteger(size) || size < 1) throw new Error('--size muss positiv und ganzzahlig sein');
    for (const impl of implementations) {
      const dir = join(out, impl.name); const data = register.emptyCatalogData();
      const dbDir = join(dir, 'work/gen-1'); const db = await database(dbDir);
      db.insert(catalogGame).values({ id: 'demo-game', kind: 'sealed', enabled: true, updatedAt: 'fixed' }).run();
      const item = db.$client.prepare(`INSERT INTO catalog_item(id,game_id,kind,slug,name_en,name_search,category,field_origin,created_at,updated_at) VALUES (?,'demo-game','sealed',?,'Synthetic','synthetic','box_collection','{"nameEn":"demo-source"}','fixed','fixed')`);
      const key = db.$client.prepare("INSERT INTO catalog_source_key(item_id,source,external_id) VALUES (?,'demo-source',?)");
      const price = db.$client.prepare("INSERT INTO catalog_price_key(item_id,variant,source,external_id,field) VALUES (?,'','demo-source',?,'trend')");
      db.$client.transaction(() => { for (let n = 1; n <= size; n++) {
        const local = values.mode === 'build' ? id(n) : `l_${id(n + size)}`;
        item.run(local, `products/${n}`); key.run(local, `key-${n}`); price.run(local, `key-${n}`);
        data.registry.push({ id: id(n), game: 'demo-game', kind: 'sealed', createdAt: 'fixed' });
        data.mappings.push({ id: id(n), game: 'demo-game', keyspace: 'item', source: 'demo-source', externalId: `key-${n}`, status: 'active', since: '20261020.1' });
      } }).immediate();
      if (values.mode === 'activation') {
        await closeDatabase(db);
        const workDir = join(dir, 'work'); const dataDir = join(dir, 'data'); const outDir = join(dir, 'out');
        await register.writeCatalogData(dataDir, data); await mkdir(outDir);
        await register.atomicJson(join(outDir, 'report.json'), { findings: [] });
        await register.atomicJson(join(workDir, 'pending.json'), { generation: 'gen-1', outDir, dataDir, workDir, dataHash: register.catalogDataHash(data), games: ['demo-game'] });
        let start = performance.now(); await impl.builder.activateGeneration({ workDir }); const changedMs = performance.now() - start;
        // Force the full unchanged-register path, rather than the existing hash shortcut.
        await register.atomicJson(join(dbDir, 'register-applied.json'), { hash: 'previous-generation' });
        start = performance.now(); await impl.builder.activateGeneration({ workDir }); const unchangedMs = performance.now() - start;
        const active = await openDatabase(dbDir); results.push({ implementation: impl.name, size, changedMs, unchangedMs, hashes: snapshot(active) }); await closeDatabase(active);
      } else {
        await closeDatabase(db); await symlink('gen-1', join(dir, 'work/current')); await register.writeCatalogData(join(dir, 'data'), data);
        const start = performance.now(); const result = await impl.builder.buildPackage({ games: [], dataDir: join(dir, 'data'), workDir: join(dir, 'work'), outDir: join(dir, 'out') });
        const elapsedMs = performance.now() - start;
        await impl.builder.applyRegisterChanges({ dataDir: join(dir, 'data'), outDir: join(dir, 'out') });
        await impl.builder.sealPackage({ outDir: join(dir, 'out'), version: result.version, dataCommit: 'synthetic', signingKeyFile: resolve('tests/fixtures/catalog-keys/test.key') });
        results.push({ implementation: impl.name, size, elapsedMs, contentHash: result.contentHash, phases: result.report.phases ?? { exportMs: (result.report as unknown as { exportMs: number }).exportMs }, maxRSS: result.report.maxRSS });
      }
    }
  }
  const before = results[0]; const after = results[1];
  const equal = results.length < 2 ? null : values.mode === 'build' ? before.contentHash === after.contentHash : JSON.stringify(before.hashes) === JSON.stringify(after.hashes);
  const report = { baseline: execFileSync('git', ['rev-parse', values.baseline], { encoding: 'utf8' }).trim(), mode: values.mode, equal, results };
  await writeFile(join(out, 'measurement.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ mode: values.mode, equal, file: join(out, 'measurement.json') })); if (equal === false) process.exitCode = 1;
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
