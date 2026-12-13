// Run after pnpm build. All runtime dependencies must come from the copied artifact.
import { existsSync } from 'node:fs';
import { mkdtemp, cp, mkdir, rm, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { randomBytes, createHash, createHmac, sign } from 'node:crypto';
import { createServer } from 'node:net';
import { createServer as createHttpServer } from 'node:http';
import { setTimeout } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { imageListCheck, strayEntries } from './prune-standalone.mjs';
import { privateIdMapHash } from './copy-id-map.mjs';
// Security-Check Durchgang 3: Das Image ist dieser Baum; außerhalb der Erlaubt-Liste (`prune-standalone.mjs`) liegt darin nichts.
const stray = await strayEntries(resolve('.next/standalone'));
assert.deepEqual(stray, [], `Nicht für die Laufzeit bestimmte Dateien im Standalone-Baum: ${stray.join(', ')}`);
// Dazu dieselben Listen wie der öffentliche Spiegel, auch in tieferen Ordnern und in `public/` (`mirror-check.ts image`). Nur im öffentlichen Spiegel
// (MIRROR_SOURCE) fehlen Prüfer und Listen; jeder andere Checkout ohne Listen ist rot (`imageListCheck`).
if (imageListCheck(process.cwd()) === 'lists') {
  for (const kind of ['worker','import']) assert.deepEqual(await readFile(`.next/standalone/dist/${kind}/mapping/sealed-tcgplayer.jsonl`), await readFile('modules/games/pokemon/mapping/sealed-tcgplayer.jsonl'));
  assert.equal(await privateIdMapHash('.next/standalone/dist/import/id-map.jsonl.gz'), await privateIdMapHash('modules/importers/pkmn-studio/id-map.jsonl.gz'), 'Private Laufzeit-Zuordnung stimmt mit der echten Quelldatei überein');
  assert.equal(spawnSync(resolve('node_modules/.bin/tsx'), ['scripts/mirror-check.ts', 'image', '.next/standalone', '--public', 'public'], { stdio: 'inherit' }).status, 0, 'Image-Prüfung mit den Spiegel-Listen');
} else {
  for (const kind of ['worker','import']) assert.equal(existsSync(`.next/standalone/dist/${kind}/mapping/sealed-tcgplayer.jsonl`),false);
  console.log('Spiegel-Baum (MIRROR_SOURCE): Erlaubt-Liste geprüft; Spiegel-Listen sind nicht Teil des Spiegels, Prüfung mit ihnen entfällt'); }
const folder = await mkdtemp(join(tmpdir(), 'packbinder-standalone-'));
let child; let httpsChild; let remote;
try {
  await cp(resolve('.next/standalone'), join(folder, 'app'), { recursive: true, verbatimSymlinks: true });
  // Only the isolated test copy receives synthetic migration mappings, never the image artifact.
  await cp(resolve('modules/importers/pkmn-studio/synthetic-id-map.jsonl.gz'), join(folder, 'app/dist/import/id-map.jsonl.gz'));
  await cp(resolve('drizzle'), join(folder, 'migrations'), { recursive: true });
  await mkdir(join(folder, 'data'));
  const packageDir = join(folder, 'package'); const keysDir = join(folder, 'keys');
  await mkdir(packageDir); await mkdir(keysDir);
  await cp(resolve('tests/fixtures/catalog-keys/trusted/test.pub'), join(keysDir, 'test.pub'));
  const fixture = JSON.parse(await readFile(resolve('tests/contract/fixtures/ok-full/records.json'), 'utf8'));
  const setId = '01K80000000000000000000001'; const itemId = '01K80000000000000000000002';
  const rows = [
    { id: setId, kind: 'set', keyOnly: false, keys: fixture[0].keys.map(k => ({ ...k, status: 'active' })), priceKeys: [], fields: { code: { value: fixture[0].code, origin: 'demo-source' }, nameEn: { value: fixture[0].nameEn, origin: 'demo-source' } } },
    { id: itemId, kind: 'card', setId, numberKey: fixture[1].number, variants: fixture[1].variants, keyOnly: false, keys: fixture[1].sourceKeys.map(k => ({ ...k, status: 'active' })), priceKeys: [], fields: Object.fromEntries(['number', 'nameEn', 'variants'].map(k => [k, { value: fixture[1][k], origin: 'demo-source' }])) },
  ];
  // Paket R1: dasselbe synthetische Paket als Image-Version 20261020.1 und als neuere Version 20261021.1 auf einem lokalen Server.
  async function writePackage(dir, version) {
    await mkdir(dir, { recursive: true });
    for (const [file, data] of Object.entries({ 'demo-game.jsonl.gz': rows, 'ids.jsonl.gz': rows.map(r => ({ id: r.id, game: 'demo-game', kind: r.kind, status: 'active' })), 'revocations.jsonl.gz': [] })) await writeFile(join(dir, file), gzipSync(data.map(r => JSON.stringify(r)).join('\n') + '\n'));
    await writeFile(join(dir, 'manifest.json'), JSON.stringify({ format: 1, version, createdAt: '2026-10-20T00:00:00.000Z', dataCommit: 'synthetic', games: { 'demo-game': { file: 'demo-game.jsonl.gz', sets: 1, items: 1, keyOnly: 0 } }, fields: { 'demo-source': ['code', 'nameEn', 'number', 'variants', 'keys'] }, contentHash: '0'.repeat(64) }));
    await writeFile(join(dir, 'LICENSE-DATA.md'), 'Synthetic test');
    const files = ['manifest.json', 'demo-game.jsonl.gz', 'ids.jsonl.gz', 'revocations.jsonl.gz', 'LICENSE-DATA.md'];
    await writeFile(join(dir, 'index.json'), JSON.stringify({ version, files: [...files] })); files.push('index.json');
    const sums = (await Promise.all(files.map(async f => createHash('sha256').update(await readFile(join(dir, f))).digest('hex') + '  ' + f + '\n'))).join('');
    await writeFile(join(dir, 'SHA256SUMS'), sums);
    await writeFile(join(dir, 'SHA256SUMS.sig'), sign(null, Buffer.from(sums), await readFile(resolve('tests/fixtures/catalog-keys/test.key'))));
  }
  await writePackage(packageDir, '20261020.1');
  const imageSums = await readFile(join(packageDir, 'SHA256SUMS'), 'utf8');
  const remoteRoot = join(folder, 'remote'); await writePackage(join(remoteRoot, '20261021.1'), '20261021.1');
  await writeFile(join(remoteRoot, 'latest.json'), JSON.stringify({ format: 1, version: '20261021.1' }));
  remote = createHttpServer((req, res) => {
    const path = new URL(req.url, 'http://loopback').pathname;
    if (!path.startsWith('/catalog/v1/') || path.includes('..')) { res.writeHead(404).end(); return; }
    readFile(join(remoteRoot, path.slice('/catalog/v1/'.length))).then(bytes => res.writeHead(200).end(bytes), () => res.writeHead(404).end());
  });
  remote.listen(0, '127.0.0.1'); await once(remote, 'listening');
  const catalogUrl = `http://127.0.0.1:${remote.address().port}/catalog/v1/`;
  const socket = createServer(); socket.listen(0, '127.0.0.1'); await once(socket, 'listening'); const port = socket.address().port; await new Promise(r => socket.close(r));
  const base = `http://localhost:${port}`;
  child = spawn(process.execPath, ['server.js'], { cwd: join(folder, 'app'), env: { ...process.env, PORT: String(port), HOSTNAME: '127.0.0.1', BASE_URL: base, DATA_DIR: join(folder, 'data'), MIGRATIONS_DIR: join(folder, 'migrations'), CATALOG_UPDATE: 'false', CATALOG_URL: catalogUrl, CATALOG_PACKAGE_DIR: packageDir, CATALOG_PUBLIC_KEYS: keysDir, PACKBINDER_TEST_MODULES: '1', WORKER_DIR: join(folder, 'app/dist/worker') }, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = ''; child.stdout.on('data', data => { logs += data; }); child.stderr.on('data', data => { logs += data; });
  for (let n = 0; n < 200; n++) {
    if (child.exitCode !== null) throw Error(`Standalone exited: ${logs}`);
    try { const health = await fetch(`${base}/api/health`); if (health.ok) break; } catch { /* not ready yet */ }
    if (n === 199) throw Error(`Standalone timeout: ${logs}`);
    await setTimeout(100);
  }
  // Übersetzte Pfade bei HOSTNAME=127.0.0.1: der Proxy schreibt auf den internen Pfad um, ohne Umleitungsschleife.
  for (const origin of [base, `http://127.0.0.1:${port}`]) {
    for (const [path, status] of [['/de/impressum', 200], ['/en/imprint', 200], ['/de/datenschutz', 200], ['/de/gibt-es-nicht', 404]]) {
      const page = await fetch(origin + path, { redirect: 'manual' });
      assert.equal(page.status, status, `${origin}${path} -> ${page.status} ${page.headers.get('location') ?? ''}`);
    }
    const internal = await fetch(`${origin}/de/imprint`, { redirect: 'manual' });
    assert.equal(internal.headers.get('location'), '/de/impressum');
    // M5a: Anmelde-Seiten unter übersetzten Pfaden, `/` nach Browsersprache, angemeldeter Bereich leitet zur Anmeldung.
    assert.equal((await fetch(`${origin}/de/registrieren`, { redirect: 'manual' })).status, 200);
    const root = await fetch(`${origin}/`, { redirect: 'manual', headers: { 'accept-language': 'de-DE' } });
    assert.equal(new URL(root.headers.get('location'), origin).pathname, '/de');
    const guarded = await fetch(`${origin}/de/einstellungen`, { redirect: 'manual' });
    assert.equal(new URL(guarded.headers.get('location'), origin).pathname + new URL(guarded.headers.get('location'), origin).search, '/de/anmelden?next=%2Fde%2Feinstellungen');
  }
  // TCG-1: Logo-Icons (Next-Dateikonvention unter src/app) kommen aus dem Artefakt und stehen im Kopf der Seite.
  for (const [path, type] of [['/icon.svg', 'image/svg+xml'], ['/favicon.ico', 'image/x-icon'], ['/apple-icon.png', 'image/png']]) {
    const icon = await fetch(base + path);
    assert.equal(icon.status, 200, `${path} -> ${icon.status}`);
    assert.equal(icon.headers.get('content-type'), type, path);
    assert.ok((await icon.arrayBuffer()).byteLength > 100, `${path} leer`);
  }
  const head = await (await fetch(`${base}/de/anmelden`)).text();
  for (const tag of [/rel="icon" href="\/icon\.svg/, /rel="icon" href="\/favicon\.ico/, /rel="apple-touch-icon" href="\/apple-icon\.png/]) assert.match(head, tag);
  // Härtung (TCG-1): Sicherheits-Kopfzeilen auf allen Routen, HSTS nur bei https-BASE_URL (wird zur Laufzeit gelesen, eigene Instanz unten).
  const securityHeaders = { 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'same-origin', 'content-security-policy': "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'", 'content-security-policy-report-only': null };
  for (const path of ['/', '/de/anmelden', '/de/imprint', '/api/health', '/icon.svg']) {
    const response = await fetch(base + path, { redirect: 'manual' });
    for (const [name, value] of Object.entries(securityHeaders)) assert.equal(response.headers.get(name), value, `${path} ${name}`);
    assert.equal(response.headers.get('x-powered-by'), null, `${path} x-powered-by`);
    assert.equal(response.headers.get('strict-transport-security'), null, `${path} HSTS bei http`);
  }
  // Security-Check TCG-5: Bildantworten behalten ihre eigene, strengere CSP (`imageResponse`); die allgemeine gilt dort nicht.
  for (const path of ['/api/images/catalog/unknown/small', '/api/photos/unknown']) {
    const response = await fetch(base + path, { redirect: 'manual' });
    assert.equal(response.headers.get('content-security-policy'), null, `${path} allgemeine CSP`);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff', `${path} nosniff`);
  }
  {
    const socket2 = createServer(); socket2.listen(0, '127.0.0.1'); await once(socket2, 'listening'); const httpsPort = socket2.address().port; await new Promise(r => socket2.close(r));
    await mkdir(join(folder, 'data-https'));
    httpsChild = spawn(process.execPath, ['server.js'], { cwd: join(folder, 'app'), env: { ...process.env, PORT: String(httpsPort), HOSTNAME: '127.0.0.1', BASE_URL: 'https://packbinder.example.test', DATA_DIR: join(folder, 'data-https'), MIGRATIONS_DIR: join(folder, 'migrations'), CATALOG_UPDATE: 'false', CATALOG_URL: 'off', CATALOG_PACKAGE: 'off', WORKER_DIR: join(folder, 'app/dist/worker') }, stdio: 'ignore' });
    const httpsBase = `http://127.0.0.1:${httpsPort}`;
    for (let n = 0; n < 200; n++) {
      if (httpsChild.exitCode !== null) throw Error('Standalone mit https-BASE_URL beendet');
      try { if ((await fetch(`${httpsBase}/api/health`)).ok) break; } catch { /* not ready yet */ }
      if (n === 199) throw Error('Standalone mit https-BASE_URL: Zeitüberschreitung');
      await setTimeout(100);
    }
    for (const path of ['/de/anmelden', '/de/imprint']) assert.equal((await fetch(httpsBase + path, { redirect: 'manual' })).headers.get('strict-transport-security'), 'max-age=31536000', `${path} HSTS bei https`);
    const exited = once(httpsChild, 'exit'); httpsChild.kill('SIGTERM'); await exited;
  }
  const TEST_PASSWORD = randomBytes(18).toString('base64url');
  // Einrichtungscode (Spec Erster Start §2): auf leerer Instanz aus dem Datenordner.
  const setupCode = (await readFile(join(folder, 'data', 'setup-code'), 'utf8')).trim();
  const signup = await fetch(`${base}/api/auth/sign-up/email`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base, 'x-setup-code': setupCode }, body: JSON.stringify({ email: 'standalone@example.test', password: TEST_PASSWORD, name: 'Standalone', country: 'DE' }) });
  assert.equal(signup.status, 200);
  assert.deepEqual(await signup.json(), { ok: true });
  const cookie = signup.headers.getSetCookie().map(v => v.split(';')[0]).join('; ');
  // Härtung (TCG-1): robots.txt sperrt alles, auch ohne Spracheinbettung durch den Proxy.
  { const robots = await fetch(`${base}/robots.txt`); assert.equal(robots.status, 200); assert.match(await robots.text(), /Disallow: \/\s*$/); }
  // Härtung (TCG-1): Health ohne Sitzung knapp, mit Admin-Sitzung vollständig.
  assert.deepEqual(await (await fetch(`${base}/api/health`)).json(), { status: 'ok', db: 'ok' });
  assert.deepEqual(Object.keys(await (await fetch(`${base}/api/health`, { headers: { cookie } })).json()).sort(), ['db', 'images', 'prices', 'pricesDegraded', 'status', 'version']);
  // Synthetic fixture setup, not a production control path. No checkout modules are imported.
  const setup = spawn(process.execPath, ['--input-type=module', '-e', "import Database from 'better-sqlite3'; const db = new Database(process.env.DATA_DIR+'/packbinder.sqlite'); db.prepare('UPDATE catalog_game SET enabled=1 WHERE id=?').run('demo-game'); db.close();"], { cwd: join(folder, 'app'), env: { ...process.env, DATA_DIR: join(folder, 'data') }, stdio: 'inherit' });
  assert.equal((await once(setup, 'exit'))[0], 0);
  const packageWorker = spawn(process.execPath, ['--input-type=module', '-e', `import { Worker } from 'node:worker_threads'; import assert from 'node:assert/strict'; const w = new Worker(new URL('./dist/worker/catalog-worker.mjs', 'file://'+process.cwd()+'/'), { execArgv: [], workerData: { task: 'package', dataDir: process.env.DATA_DIR, dir: process.env.CATALOG_PACKAGE_DIR, keysDir: process.env.CATALOG_PUBLIC_KEYS, games: ['demo-game'] } }); let result; w.on('message', m => { result = m; }); w.on('exit', code => { assert.equal(code,0); assert.deepEqual(result.result.games,['demo-game']); });`], { cwd: join(folder, 'app'), env: { ...process.env, DATA_DIR: join(folder, 'data'), CATALOG_PACKAGE_DIR: packageDir, CATALOG_PUBLIC_KEYS: keysDir, PACKBINDER_TEST_MODULES: '1' }, stdio: 'inherit' });
  assert.equal((await once(packageWorker, 'exit'))[0], 0);
  // Kontokennung wie formScope (HMAC über die Nutzer-ID mit dem Geheimnis der Instanz), ohne Checkout-Module.
  const secret = process.env.BETTER_AUTH_SECRET || (await readFile(join(folder, 'data/auth-secret'), 'utf8')).trim();
  const session = await (await fetch(`${base}/api/auth/get-session`, { headers: { cookie } })).json();
  assert.equal(session.user.role, 'admin');
  const scope = createHmac('sha256', secret).update(`form-scope:${session.user.id}`).digest('hex').slice(0, 32);
  const res = await fetch(`${base}/api/admin/catalog/sync`, { method: 'POST', headers: { 'content-type': 'application/json', cookie, origin: base, 'x-packbinder-scope': scope }, body: JSON.stringify({ gameId: 'demo-game' }) });
  const body = await res.json(); assert.equal(res.status, 200, JSON.stringify(body)); assert.ok(body.result.items.updated + body.result.items.unchanged > 0);
  // Paket R1: der Admin-Lauf lädt die neuere Version vom lokalen Server, importiert sie und lässt das Image-Paket unverändert.
  assert.deepEqual(body.result.download, { status: 'downloaded', version: '20261021.1' }, JSON.stringify(body.result));
  assert.equal(body.result.package.version, '20261021.1', JSON.stringify(body.result.package));
  assert.equal(JSON.parse(await readFile(join(folder, 'data/catalog/packages/20261021.1/manifest.json'), 'utf8')).version, '20261021.1');
  assert.equal(await readFile(join(packageDir, 'SHA256SUMS'), 'utf8'), imageSums);
  const pricesWorker = spawn(process.execPath, ['--input-type=module', '-e', `import Database from 'better-sqlite3'; import { Worker } from 'node:worker_threads'; import assert from 'node:assert/strict'; const db = new Database(process.env.DATA_DIR+'/packbinder.sqlite'); db.prepare('INSERT OR REPLACE INTO instance_meta(key,value) VALUES (?,?)').run('source:cardmarket:enabled','false'); db.close(); const w = new Worker(new URL('./dist/worker/catalog-worker.mjs', 'file://'+process.cwd()+'/'), { execArgv: [], workerData: { task: 'prices', dataDir: process.env.DATA_DIR, gameId: 'demo-game', timezone: 'Europe/Berlin' } }); let result; w.on('message', m => { result = m; }); w.on('exit', code => { assert.equal(code,0); assert.equal(result.result.games[0].sources.cardmarket.status,'off'); });`], { cwd: join(folder, 'app'), env: { ...process.env, DATA_DIR: join(folder, 'data'), PACKBINDER_TEST_MODULES: '1' }, stdio: 'inherit' });
  assert.equal((await once(pricesWorker, 'exit'))[0], 0);
const snapshotWorker = spawn(process.execPath, ['--input-type=module', '-e', `import Database from 'better-sqlite3'; import { Worker } from 'node:worker_threads'; import assert from 'node:assert/strict'; const db = new Database(process.env.DATA_DIR+'/packbinder.sqlite'); const user = db.prepare('SELECT id FROM user LIMIT 1').get(); const item = db.prepare(\"SELECT id FROM catalog_item WHERE kind='card' LIMIT 1\").get(); db.prepare('INSERT INTO collection_entry (id,user_id,item_id,quantity,language,variant,condition,purchase_minor,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)').run('standalone-entry',user.id,item.id,2,'en','plain','NM',123,'now','now'); db.close(); const w = new Worker(new URL('./dist/worker/catalog-worker.mjs', 'file://'+process.cwd()+'/'), { execArgv: [], workerData: { task: 'snapshot', dataDir: process.env.DATA_DIR, timezone: 'Europe/Berlin' } }); let result; w.on('message', m => { result = m; }); w.on('exit', code => { assert.equal(code,0); assert.equal(result.result.recorded,1); const check = new Database(process.env.DATA_DIR+'/packbinder.sqlite'); assert.deepEqual(check.prepare('SELECT purchase_fallback_minor, cost_minor, pieces FROM collection_snapshot').get(), { purchase_fallback_minor: 246, cost_minor: 246, pieces: 2 }); check.close(); });`], { cwd: join(folder, 'app'), env: { ...process.env, DATA_DIR: join(folder, 'data'), PACKBINDER_TEST_MODULES: '1' }, stdio: 'inherit' });
  assert.equal((await once(snapshotWorker, 'exit'))[0], 0);
  // Umzug PKMN Studio (Plan U3): gebündelter Konto-Import außerhalb des Checkouts; bei laufender App Abbruch, danach bei gestoppter App.
  const exportFile = join(folder, 'daten.json');
  await writeFile(exportFile, JSON.stringify({ kopf: { format: 'pkmn.studio-datenexport/1', abgeschnitten: false }, daten: { portfolios: [{ id: 1, name: 'Synthetic folder' }],
    cards: [{ id: 1, name: 'Synthetic card', tcg_card_id: 'synthetic-0', status: 'active', quantity: 1, portfolio_id: 1 }],
    products: [{ id: 2, name: 'Synthetic box', type: 'ETB', purchase_price: 10, purchase_date: '2025-01-01', quantity: 2, catalog_product_id: null, status: 'active', language: 'EN', game: 'pokemon', portfolio_id: 1 }] } }));
  const runImport = async (...args) => {
    const run = spawn(process.execPath, ['dist/import/pkmn-studio.mjs', '--from', exportFile, '--to', 'standalone@example.test', ...args], { cwd: join(folder, 'app'), env: { ...process.env, DATA_DIR: join(folder, 'data'), MIGRATIONS_DIR: join(folder, 'migrations') }, stdio: ['ignore', 'pipe', 'inherit'] });
    let out = ''; run.stdout.on('data', data => { out += data; }); const [code] = await once(run, 'exit'); return { code, output: JSON.parse(out) };
  };
  const running = await runImport('--dry-run'); assert.deepEqual([running.code, running.output.status], [2, 'app-running']);
  { const exited = once(child, 'exit'); child.kill('SIGTERM'); await exited; }
  const clear = spawn(process.execPath, ['--input-type=module', '-e', "import Database from 'better-sqlite3'; const db = new Database(process.env.DATA_DIR+'/packbinder.sqlite'); db.prepare('DELETE FROM collection_entry').run(); db.close();"], { cwd: join(folder, 'app'), env: { ...process.env, DATA_DIR: join(folder, 'data') }, stdio: 'inherit' });
  assert.equal((await once(clear, 'exit'))[0], 0);
  const dry = await runImport('--dry-run'); assert.deepEqual([dry.code, dry.output.status, dry.output.target.kept], [0, 'dry-run', ['collection_snapshot']]);
  const done = await runImport(); assert.deepEqual([done.code, done.output.status, done.output.summary.imported, done.output.summary.pending], [0, 'imported', { entries: 1, pieces: 2, ownProducts: 1, folders: 1, status: { active: 2, opened: 0, sold: 0 }, bySetNumber: 0 }, { 'unmatched-no-id': { rows: 1, pieces: 1 } }]);
  assert.ok(!JSON.stringify(done.output).includes('Synthetic'));
  const again = await runImport(); assert.deepEqual([again.code, again.output.status], [0, 'already-imported']);
  // Plan Öffnen B2: Ersetzen des unveränderten Imports über das Manifest.
  const replaced = await runImport('--replace-import'); assert.deepEqual([replaced.code, replaced.output.status, replaced.output.replace.removed], [0, 'replaced', { entries: 1, folders: 1, ownProducts: 1 }]);
  // Umzug Teil 2 (Plan A1): gebündelter Archiv-Import mit der synthetischen Zuordnung, bei gestoppter App.
  const archiveFile = join(folder, 'archiv.csv.gz');
  await writeFile(archiveFile, gzipSync(['item_id,item_type,price,currency,source,price_type,variant,snapshot_date,recorded_at',
    'synthetic-a,catalog_card,1.5,EUR,guide,fair,normal,2026-07-01 06:00:00+00,2026-07-01 06:00:01+00',
    'synthetic-a,catalog_card,2,EUR,guide,fair,normal,2026-07-02 06:00:00+00,2026-07-02 06:00:01+00',
    'synthetic-b,catalog_card,3,EUR,other,fair,normal,2026-07-02 06:00:00+00,2026-07-02 06:00:01+00'].join('\n') + '\n'));
  const runArchive = async (...args) => {
    const run = spawn(process.execPath, ['dist/import/price-archive.mjs', '--game', 'demo-game', '--source', 'demo-source', '--file', archiveFile, ...args], { cwd: join(folder, 'app'), env: { ...process.env, DATA_DIR: join(folder, 'data'), MIGRATIONS_DIR: join(folder, 'migrations'), PACKBINDER_TEST_MODULES: '1' }, stdio: ['ignore', 'pipe', 'inherit'] });
    let out = ''; run.stdout.on('data', data => { out += data; }); const [code] = await once(run, 'exit'); return { code, output: JSON.parse(out) };
  };
  const archiveDry = await runArchive('--dry-run'); assert.deepEqual([archiveDry.code, archiveDry.output.status, archiveDry.output.points, archiveDry.output.skipped], [0, 'dry-run', 2, { 'other-source': 1 }]);
  const archiveDone = await runArchive(); assert.deepEqual([archiveDone.code, archiveDone.output.status, archiveDone.output.written], [0, 'imported', { series: 1, changes: 2, periods: 1 }]);
  assert.equal((await runArchive()).output.status, 'already-imported');
  // TCG-31: the built USD archive CLI must find its mapping outside the checkout.
  await writeFile(join(folder,'app/dist/import/mapping/sealed-tcgplayer.jsonl'),JSON.stringify({cm:900099,tcgplayer:99,via:'both',pptRows:[7]})+'\n');
  const sealedSetup = spawn(process.execPath,['--input-type=module','-e', `import Database from 'better-sqlite3'; const db = new Database(process.env.DATA_DIR+'/packbinder.sqlite');
    db.prepare("INSERT OR IGNORE INTO catalog_game(id,kind,enabled,updated_at) VALUES ('pokemon','full',1,'now')").run();
    db.prepare("INSERT INTO catalog_item(id,game_id,kind,name_en,name_search,slug,field_origin,created_at,updated_at) VALUES ('sealed-usd','pokemon','sealed','Synthetic','synthetic','sealed-usd','{}','now','now')").run();
    db.prepare("INSERT INTO catalog_source_key(item_id,source,external_id) VALUES ('sealed-usd','cardmarket','900099')").run();
    db.prepare("INSERT INTO catalog_price_key(item_id,variant,source,external_id,field) VALUES ('sealed-usd','','tcgcsv','99:Normal','marketPrice')").run(); db.close();`],{cwd:join(folder,'app'),env:{...process.env,DATA_DIR:join(folder,'data')},stdio:'inherit'});
  assert.equal((await once(sealedSetup,'exit'))[0],0);
  const sealedFile = join(folder,'sealed.csv.gz');
  await writeFile(sealedFile,gzipSync('item_id,item_type,price,currency,source,price_type,variant,snapshot_date,recorded_at\n7,catalog,12.34,USD,ppt_usd,ppt_history,,2026-02-09T12:00:00+00:00,2026-02-09T12:00:00+00:00\n'));
  const sealedCli = spawn(process.execPath,['dist/import/price-archive.mjs','--game','pokemon','--source','tcgcsv','--file',sealedFile,'--dry-run'],{cwd:join(folder,'app'),env:{...process.env,DATA_DIR:join(folder,'data'),MIGRATIONS_DIR:join(folder,'migrations'),PACKBINDER_TEST_MODULES:'1'},stdio:['ignore','pipe','inherit']});
  let sealedOutput=''; sealedCli.stdout.on('data',data => {sealedOutput+=data;});
  assert.equal((await once(sealedCli,'exit'))[0],0); assert.equal(JSON.parse(sealedOutput).points,1);
  // Gap CLI against a tiny synthetic file, using only the isolated built artifact.
  const gapEnv = {...process.env,DATA_DIR:join(folder,'data'),MIGRATIONS_DIR:join(folder,'migrations'),PACKBINDER_TEST_MODULES:'1'};
  const runSealed = async (...args) => {
    const cli = spawn(process.execPath,['dist/import/price-archive.mjs','--game','pokemon','--source','tcgcsv','--file',sealedFile,...args],{cwd:join(folder,'app'),env:gapEnv,stdio:['ignore','pipe','inherit']});
    let output = ''; cli.stdout.on('data',data => {output += data;});
    const [code] = await once(cli,'exit'); return {code,output:JSON.parse(output)};
  };
  assert.equal((await runSealed()).code,0);
  const gapSetup = spawn(process.execPath,['--input-type=module','-e', `import Database from 'better-sqlite3'; const db = new Database(process.env.DATA_DIR+'/prices/pokemon.sqlite');
    const day = d => Math.floor(Date.parse(d)/86400000);
    db.prepare("UPDATE price_archive SET last_day = ? WHERE source = 'tcgcsv'").run(day('2026-07-14'));
    for (const d of ['15','16','18','19','20']) db.prepare("INSERT INTO import_run(source,day,status,published_at,archive) VALUES ('tcgcsv',?,'ok',?,0)").run('2026-07-'+d,'2026-07-'+d+'T12:00:00Z');
    const id = db.prepare("SELECT id FROM price_series WHERE external_id = '99:Normal'").pluck().get();
    db.prepare('INSERT INTO price_coverage(series_id,from_day,to_day) VALUES (?,?,NULL)').run(id,day('2026-07-19'));
    db.prepare('INSERT INTO price_value(series_id,day,value_minor) VALUES (?,?,2000)').run(id,day('2026-07-19'));
    db.prepare('INSERT INTO price_current(series_id,valid_from,value_minor) VALUES (?,?,2000)').run(id,day('2026-07-19')); db.close();`],{cwd:join(folder,'app'),env:gapEnv,stdio:'inherit'});
  assert.equal((await once(gapSetup,'exit'))[0],0);
  await writeFile(sealedFile,gzipSync('item_id,item_type,price,currency,source,price_type,variant,snapshot_date,recorded_at\n'+['15','16','18'].map(d => `7,catalog,12.34,USD,ppt_usd,ppt_history,,2026-07-${d}T12:00:00Z,2026-07-${d}T12:00:00Z\n`).join('')));
  const gapDry = await runSealed('--gap','--dry-run'); assert.equal(gapDry.code,0); assert.equal(gapDry.output.written.series,1);
  const gapDone = await runSealed('--gap'); assert.equal(gapDone.code,0); assert.deepEqual(gapDone.output.written,{series:1,changes:1,periods:1});
  const gapAgain = await runSealed('--gap'); assert.equal(gapAgain.output.skipped['gap-filled'],3); assert.equal(gapAgain.output.written.series,0);
  // Bestellungen (Spec Bestellungen, Plan P1): gebündelter Import in die Liste „Zu klären“, bei gestoppter App.
  const ordersFile = join(folder, 'bestellungen.json');
  await writeFile(ordersFile, JSON.stringify({ format: 'packbinder-pending-orders', version: 1, lines: [{ key: `synthetic-order-${1}`, kind: 'card', gameId: 'demo-game',
    name: 'Synthetic order card', quantity: 1, purchaseMinor: 199, purchaseCurrency: 'EUR', purchaseDate: '2026-03-10', shop: 'Synthetic shop', orderNumber: 'S-1', position: 1 }] }));
  const runPending = async (...args) => {
    const run = spawn(process.execPath, ['dist/import/pending.mjs', '--to', 'standalone@example.test', '--file', ordersFile, ...args], { cwd: join(folder, 'app'), env: { ...process.env, DATA_DIR: join(folder, 'data'), MIGRATIONS_DIR: join(folder, 'migrations'), PACKBINDER_TEST_MODULES: '1' }, stdio: ['ignore', 'pipe', 'inherit'] });
    let out = ''; run.stdout.on('data', data => { out += data; }); const [code] = await once(run, 'exit'); return { code, output: JSON.parse(out) };
  };
  const pendingDry = await runPending('--dry-run'); assert.deepEqual([pendingDry.code, pendingDry.output], [0, { status: 'dry-run', counts: { new: 1, likelyDuplicate: 0, skippedKey: 0, matchedByKey: 0 } }]);
  const pendingDone = await runPending(); assert.deepEqual([pendingDone.code, pendingDone.output.status, pendingDone.output.counts.new], [0, 'imported', 1]);
  assert.deepEqual((await runPending()).output.counts, { new: 0, likelyDuplicate: 0, skippedKey: 1, matchedByKey: 0 });
  // Wertverlauf (Spec Karten §3): gebündelter Import eines erfundenen Tages vor dem ersten eigenen Stand, bei gestoppter App.
  const historyFile = join(folder, 'wertverlauf.json');
  await writeFile(historyFile, JSON.stringify({ format: 'packbinder-value-history', version: 1, gameId: 'demo-game', currency: 'EUR',
    days: [{ day: '2020-01-02', cards: { valueMinor: 1234, pieces: 2 }, sealed: { valueMinor: 0, pieces: 0 }, costMinor: 1000 }] }));
  const runHistory = async (...args) => {
    const run = spawn(process.execPath, ['dist/import/value-history.mjs', '--to', 'standalone@example.test', '--file', historyFile, ...args], { cwd: join(folder, 'app'), env: { ...process.env, DATA_DIR: join(folder, 'data'), MIGRATIONS_DIR: join(folder, 'migrations'), PACKBINDER_TEST_MODULES: '1' }, stdio: ['ignore', 'pipe', 'inherit'] });
    let out = ''; run.stdout.on('data', data => { out += data; }); const [code] = await once(run, 'exit'); return { code, output: JSON.parse(out) };
  };
  const historyDry = await runHistory('--dry-run'); assert.deepEqual([historyDry.code, historyDry.output.status, historyDry.output.counts.new], [0, 'dry-run', 1]);
  const historyDone = await runHistory(); assert.deepEqual([historyDone.code, historyDone.output.status, historyDone.output.counts.new], [0, 'imported', 1]);
  assert.deepEqual([(await runHistory()).output.counts.new, (await runHistory()).output.counts.existing], [0, 1]);
  // Bilder (Spec Bilder B6): gebündelter Vorab-Befehl bei gestoppter App; Bilder sind aus, also bricht er mit Code ab, ohne Abruf.
  const prefetch = spawn(process.execPath, ['dist/images/prefetch.mjs', '--game', 'demo-game'], { cwd: join(folder, 'app'), env: { ...process.env, DATA_DIR: join(folder, 'data'), MIGRATIONS_DIR: join(folder, 'migrations'), PACKBINDER_TEST_MODULES: '1' }, stdio: ['ignore', 'pipe', 'inherit'] });
  let prefetchOut = ''; prefetch.stdout.on('data', data => { prefetchOut += data; }); const [prefetchCode] = await once(prefetch, 'exit');
  assert.deepEqual([prefetchCode, JSON.parse(prefetchOut).status], [1, 'images-off']);
  console.log('Standalone outside checkout: HTTP signup + built worker package + download + sync + prices + snapshot + PKMN import + price archive + pending orders + value history + image prefetch OK');
} finally {
  if (child && child.exitCode === null) { const exited = once(child, 'exit'); child.kill('SIGTERM'); await exited; }
  if (httpsChild && httpsChild.exitCode === null) { const exited = once(httpsChild, 'exit'); httpsChild.kill('SIGTERM'); await exited; }
  remote?.close();
  await rm(folder, { recursive: true, force: true });
}
