import { access, cp, lstat, mkdir, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash, sign } from 'node:crypto';
import { expect, test } from 'vitest';
import { eq } from 'drizzle-orm';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { catalogDb } from '../../../tests/helpers/catalog';
import { SET_ID, packageRows, resignTestPackage, testKeys, testPackage } from '../../../tests/helpers/catalog-package';
import { catalogServer, dirFingerprint, publishTestPackage } from '../../../tests/helpers/catalog-server';
import { catalogGame, catalogPackageState, catalogSet } from '../db/schema/catalog';
import { currentPackageDir, downloadedPackagesDir, importCurrentPackage, importPackage, packageFloor } from './package-import';
import { readSignedManifest, verifyPackage } from './package-verify';
import { downloadPackage, incomingPackagesDir } from './package-download';
import { closeDatabase, openDatabase } from '../db/client';
const tmp = useTmpDir(); const cleanup = useCleanup();
const exists = (path: string) => access(path).then(() => true, () => false);

async function setup() {
  const dataDir = tmp(); const imageDir = await testPackage(join(tmp(), 'package'), { version: '20261020.1' }); const root = tmp();
  const server = await catalogServer(root, cleanup); const image = await dirFingerprint(imageDir);
  const opts = { url: server.url, dataDir, imageDir, keysDir: testKeys, appVersion: '9.9.9', signal: new AbortController().signal };
  // „Keine Änderung“: kein Download-Ordner neu, kein halber Ordner, Image-Paket bitgleich.
  async function unchanged(before: string[] = []) {
    expect(await readdir(downloadedPackagesDir(dataDir)).catch(() => [])).toEqual(before);
    expect(await exists(incomingPackagesDir(dataDir))).toBe(false);
    expect(await dirFingerprint(imageDir)).toEqual(image);
  }
  return { dataDir, imageDir, root, server, opts, unchanged };
}
async function rejects(promise: Promise<unknown>, code: string) {
  await expect(promise).rejects.toMatchObject({ code });
}
async function resignSums(dir: string, sums: string, key = 'test') {
  await writeFile(join(dir, 'SHA256SUMS'), sums);
  await writeFile(join(dir, 'SHA256SUMS.sig'), sign(null, Buffer.from(sums), await readFile(join(testKeys, `../${key}.key`))));
}

test('a newer version is downloaded, verified, moved atomically and imported; the image package stays untouched', async () => {
  const { dataDir, imageDir, root, server, opts, unchanged } = await setup(); const db = await catalogDb(dataDir, cleanup);
  await mkdir(join(incomingPackagesDir(dataDir), '20261021.1'), { recursive: true }); await writeFile(join(incomingPackagesDir(dataDir), '20261021.1', 'half'), 'x');
  await publishTestPackage(root, { version: '20261021.1' });
  expect(await downloadPackage(opts)).toEqual({ status: 'downloaded', version: '20261021.1' });
  await unchanged(['20261021.1']);
  expect(server.requests.every(r => r.userAgent === 'Packbinder/9.9.9' && !r.cookie)).toBe(true);
  expect(server.requests.map(r => r.path).slice(0, 3)).toEqual(['/catalog/v1/latest.json', '/catalog/v1/20261021.1/SHA256SUMS', '/catalog/v1/20261021.1/SHA256SUMS.sig']);
  const current = await currentPackageDir({ imageDir, dataDir, keysDir: testKeys });
  expect(current).toEqual({ dir: join(downloadedPackagesDir(dataDir), '20261021.1'), version: '20261021.1', origin: 'download' });
  await importPackage(db, current!.dir, { games: ['demo-game'], keysDir: testKeys, signal: opts.signal });
  expect(db.select().from(catalogPackageState).where(eq(catalogPackageState.gameId, 'demo-game')).get()).toMatchObject({ version: '20261021.1', status: 'complete' });
  // Gleiche Version noch einmal: nur der Wegweiser wird gelesen.
  server.requests.length = 0;
  expect(await downloadPackage(opts)).toEqual({ status: 'current', version: '20261021.1' });
  expect(server.requests.map(r => r.path)).toEqual(['/catalog/v1/latest.json']);
});
test('after the download folder was lost, the imported version is loaded again', async () => {
  const { root, opts, unchanged } = await setup(); await publishTestPackage(root, { version: '20261021.1' });
  expect(await downloadPackage({ ...opts, keep: ['20261021.1'] })).toEqual({ status: 'downloaded', version: '20261021.1' });
  await unchanged(['20261021.1']);
});
test('only the newest download and the imported versions are kept', async () => {
  const { dataDir, root, opts, unchanged } = await setup(); const packages = downloadedPackagesDir(dataDir);
  for (const version of ['20261019.1', '20261021.1']) await testPackage(join(packages, version), { version });
  await mkdir(join(packages, 'fremd')); await publishTestPackage(root, { version: '20261022.1' });
  expect(await downloadPackage({ ...opts, keep: ['20261021.1'] })).toEqual({ status: 'downloaded', version: '20261022.1' });
  await unchanged(['20261021.1', '20261022.1', 'fremd'].sort());
});
test.each([['equal', '20261020.1', []], ['older', '20261019.9', ['20261019.9']]])('%s version is not downloaded', async (_, version, keep) => {
  const { root, server, opts, unchanged } = await setup(); await publishTestPackage(root, { version });
  expect(await downloadPackage({ ...opts, keep })).toMatchObject({ status: 'current' });
  expect(server.requests.map(r => r.path)).toEqual(['/catalog/v1/latest.json']); await unchanged();
});
test.each([
  ['wrong signature', 'SIGNATURE_INVALID', async (dir: string) => { await testPackage(dir, { version: '20261021.1', key: 'foreign' }); }],
  ['wrong hash', 'CHECKSUM_INVALID', async (dir: string) => { await writeFile(join(dir, 'LICENSE-DATA.md'), 'manipuliert'); }],
  ['missing file', 'HTTP_404', async (dir: string) => { await rm(join(dir, 'ids.jsonl.gz')); }],
  ['path with ..', 'PATH_INVALID', async (dir: string) => { await resignSums(dir, (await readFile(join(dir, 'SHA256SUMS'), 'utf8')) + `${'0'.repeat(64)}  ../../evil\n`); }],
  ['absolute path', 'PATH_INVALID', async (dir: string) => { await resignSums(dir, (await readFile(join(dir, 'SHA256SUMS'), 'utf8')) + `${'0'.repeat(64)}  /evil\n`); }],
  ['oversized manifest.json', 'TOO_LARGE', async (dir: string) => { await writeFile(join(dir, 'manifest.json'), (await readFile(join(dir, 'manifest.json'), 'utf8')) + ' '.repeat(1024 * 1024)); await resignTestPackage(dir); }],
  ['oversized index.json', 'TOO_LARGE', async (dir: string) => { await writeFile(join(dir, 'index.json'), (await readFile(join(dir, 'index.json'), 'utf8')) + ' '.repeat(1024 * 1024)); await resignTestPackage(dir); }],
  ['oversized SHA256SUMS', 'TOO_LARGE', async (dir: string) => { await resignSums(dir, (await readFile(join(dir, 'SHA256SUMS'), 'utf8')) + '#'.repeat(1024 * 1024)); }],
  ['oversized signature', 'TOO_LARGE', async (dir: string) => { await writeFile(join(dir, 'SHA256SUMS.sig'), Buffer.alloc(1025)); }],
  ['manifest version differs from latest.json', 'VERSION_MISMATCH', async (dir: string) => { await testPackage(dir, { version: '20261022.1' }); }],
])('%s changes nothing and reports %s', async (_, code, damage) => {
  const { dataDir, root, server, opts, unchanged } = await setup(); const dir = await publishTestPackage(root, { version: '20261021.1' }); await damage(dir);
  await rejects(downloadPackage(opts), code); await unchanged();
  expect(await exists(join(dataDir, 'evil'))).toBe(false); expect(await exists(join(dataDir, 'catalog', 'evil'))).toBe(false);
  if (code === 'SIGNATURE_INVALID') expect(server.requests.map(r => r.path)).not.toContain('/catalog/v1/20261021.1/manifest.json');
});
test('a revoked signing key rejects the package before its payload', async () => {
  const { root, server, opts, unchanged } = await setup(); await publishTestPackage(root, { version: '20261021.1' });
  const keysDir = tmp(); await cp(testKeys, keysDir, { recursive: true }); await writeFile(join(keysDir, 'revoked.txt'), 'test.pub\n');
  await rejects(downloadPackage({ ...opts, keysDir }), 'SIGNATURE_INVALID'); await unchanged();
  expect(server.requests.map(r => r.path)).not.toContain('/catalog/v1/20261021.1/manifest.json');
});
test.each([
  ['a path', '{"format":1,"version":"../x"}', 'LATEST_INVALID'],
  ['an invalid version', '{"format":1,"version":"20261021"}', 'LATEST_INVALID'],
  ['another format', '{"format":2,"version":"20261021.1"}', 'LATEST_INVALID'],
  ['no JSON', 'nicht json', 'LATEST_INVALID'],
  ['more than 4 KiB', JSON.stringify({ format: 1, version: '20261021.1', pad: ' '.repeat(4096) }), 'TOO_LARGE'],
])('latest.json with %s is rejected without further requests', async (_, body, code) => {
  const { root, server, opts, unchanged } = await setup(); await writeFile(join(root, 'latest.json'), body);
  await rejects(downloadPackage(opts), code); await unchanged();
  expect(server.requests.map(r => r.path)).toEqual(['/catalog/v1/latest.json']);
});
test('size limits per file and per package abort the download', async () => {
  const { root, opts, unchanged } = await setup(); const dir = await publishTestPackage(root, { version: '20261021.1' });
  const files = await readdir(dir); const sizes = await Promise.all(files.map(async f => (await readFile(join(dir, f))).length));
  const payload = files.map((f, n) => [f, sizes[n]] as const).filter(([f]) => !['SHA256SUMS', 'SHA256SUMS.sig', 'manifest.json', 'index.json'].includes(f));
  await rejects(downloadPackage({ ...opts, limits: { file: Math.max(...payload.map(([, n]) => n)) - 1 } }), 'TOO_LARGE'); await unchanged();
  await rejects(downloadPackage({ ...opts, limits: { total: sizes.reduce((a, b) => a + b, 0) - 1 } }), 'TOO_LARGE'); await unchanged();
  expect(await downloadPackage({ ...opts, limits: { total: sizes.reduce((a, b) => a + b, 0) } })).toMatchObject({ status: 'downloaded' });
});
test('redirects stay on the same origin and are limited to three', async () => {
  const { root, server, opts, unchanged } = await setup(); await publishTestPackage(root, { version: '20261021.1' });
  const to = (location: string) => (_req: unknown, res: import('node:http').ServerResponse) => { res.writeHead(302, { location, 'set-cookie': 'tracking=1' }).end(); };
  server.routes.set('/catalog/v1/latest.json', to(`http://localhost:${server.port}/catalog/v1/20261021.1/../latest-real.json`));
  await rejects(downloadPackage(opts), 'REDIRECT_FORBIDDEN'); await unchanged();
  for (let n = 0; n < 4; n++) server.routes.set(`/catalog/v1/hop${n}`, to(`/catalog/v1/hop${n + 1}`));
  server.routes.set('/catalog/v1/latest.json', to('/catalog/v1/hop0'));
  await rejects(downloadPackage(opts), 'REDIRECT_LIMIT'); await unchanged();
  await cp(join(root, 'latest.json'), join(root, 'moved.json'));
  server.routes.set('/catalog/v1/latest.json', to('/catalog/v1/moved.json'));
  expect(await downloadPackage(opts)).toEqual({ status: 'downloaded', version: '20261021.1' });
  expect(server.requests.filter(r => r.path !== '/catalog/v1/latest.json').every(r => !r.cookie)).toBe(true);
});
test('server errors, no network and timeouts are reported as codes', async () => {
  const { root, server, opts, unchanged } = await setup(); await publishTestPackage(root, { version: '20261021.1' });
  server.routes.set('/catalog/v1/20261021.1/SHA256SUMS', (_req, res) => { res.writeHead(500).end(); });
  await rejects(downloadPackage(opts), 'HTTP_500'); await unchanged();
  server.routes.set('/catalog/v1/20261021.1/SHA256SUMS', () => { /* antwortet nie */ });
  await rejects(downloadPackage({ ...opts, limits: { responseMs: 200 } }), 'TIMEOUT'); await unchanged();
  server.routes.set('/catalog/v1/20261021.1/SHA256SUMS', (_req, res) => { res.writeHead(200); const tick = setInterval(() => res.write('#'), 50); res.on('close', () => clearInterval(tick)); });
  await rejects(downloadPackage({ ...opts, limits: { runMs: 400 } }), 'TIMEOUT'); await unchanged();
  await rejects(downloadPackage({ ...opts, url: 'http://127.0.0.1:9/catalog/v1/' }), 'NETWORK'); await unchanged();
});
test('a download broken off mid-file leaves nothing behind and the next run loads it again', async () => {
  const { root, server, opts, unchanged } = await setup(); const dir = await publishTestPackage(root, { version: '20261021.1' });
  const bytes = await readFile(join(dir, 'demo-game.jsonl.gz'));
  server.routes.set('/catalog/v1/20261021.1/demo-game.jsonl.gz', (_req, res) => { res.writeHead(200, { 'content-length': bytes.length }); res.write(bytes.subarray(0, 10)); setTimeout(() => res.destroy(), 20); });
  await rejects(downloadPackage(opts), 'NETWORK'); await unchanged();
  server.routes.clear();
  expect(await downloadPackage(opts)).toEqual({ status: 'downloaded', version: '20261021.1' });
  expect(createHash('sha256').update(await readFile(join(downloadedPackagesDir(opts.dataDir), '20261021.1', 'demo-game.jsonl.gz'))).digest('hex')).toBe(createHash('sha256').update(bytes).digest('hex'));
});
test('a stopped job aborts the download without a code and without leftovers', async () => {
  const { root, server, opts, unchanged } = await setup(); await publishTestPackage(root, { version: '20261021.1' });
  const controller = new AbortController();
  server.routes.set('/catalog/v1/20261021.1/SHA256SUMS', () => { controller.abort(); });
  await expect(downloadPackage({ ...opts, signal: controller.signal })).rejects.toThrow(); await unchanged();
});
test.each(['manifest.json', 'index.json', 'SHA256SUMS', 'SHA256SUMS.sig'])('local packages enforce the metadata limit for %s', async file => {
  const dir = await testPackage(tmp(), { version: '20261021.1' });
  if (file.endsWith('.json')) { await writeFile(join(dir, file), (await readFile(join(dir, file), 'utf8')) + ' '.repeat(1024 * 1024)); await resignTestPackage(dir); }
  else if (file === 'SHA256SUMS') await resignSums(dir, (await readFile(join(dir, file), 'utf8')) + '#'.repeat(1024 * 1024));
  else await writeFile(join(dir, file), Buffer.alloc(1025));
  await rejects(readSignedManifest(dir, testKeys, new AbortController().signal), 'TOO_LARGE');
  await rejects(verifyPackage(dir, testKeys), 'TOO_LARGE');
});

// Nachbesserung nach dem Gegenlesen (Befund 1): Symlinks unter DATA_DIR/catalog/ brechen den Lauf vor jeder Änderung ab.
test.each(['catalog', 'incoming', 'packages', 'version'])('a symlinked %s folder stops the download before any change; the image package stays', async kind => {
  const { dataDir, root, server, opts } = await setup(); const outside = tmp(); const catalog = join(dataDir, 'catalog'); const packages = downloadedPackagesDir(dataDir);
  // Wie im Befund: das als Image konfigurierte Paket liegt im Ziel des Symlinks und würde beim Aufräumen gelöscht.
  const imageDir = await testPackage(join(outside, kind === 'catalog' ? 'packages' : '', '20261019.1'), { version: '20261019.1' });
  if (kind === 'catalog') await symlink(outside, catalog);
  else if (kind === 'incoming') { await mkdir(catalog); await symlink(outside, join(catalog, 'incoming')); }
  else if (kind === 'packages') { await mkdir(catalog); await symlink(outside, packages); }
  else { await mkdir(packages, { recursive: true }); await symlink(imageDir, join(packages, '20261019.1')); }
  const before = await dirFingerprint(outside); await publishTestPackage(root, { version: '20261021.1' });
  await rejects(downloadPackage({ ...opts, imageDir }), 'PATH_UNSAFE');
  expect(await dirFingerprint(outside)).toEqual(before); expect(await readdir(outside)).toEqual(kind === 'catalog' ? ['packages'] : ['20261019.1']);
  expect((await lstat(kind === 'catalog' ? catalog : kind === 'version' ? join(packages, '20261019.1') : join(catalog, kind))).isSymbolicLink()).toBe(true);
  expect(server.requests).toEqual([]);
});
test.each([['is', ''], ['contains', 'image']])('cleaning up never deletes a folder that %s the image package', async (_, inner) => {
  const { dataDir, root, opts } = await setup(); const packages = downloadedPackagesDir(dataDir);
  const imageDir = await testPackage(join(packages, '20261019.1', inner), { version: '20261019.1' }); const before = await dirFingerprint(imageDir);
  await publishTestPackage(root, { version: '20261021.1' });
  expect(await downloadPackage({ ...opts, imageDir })).toEqual({ status: 'downloaded', version: '20261021.1' });
  expect(await dirFingerprint(imageDir)).toEqual(before);
});

// Befund 2: die höchste je eingelesene Version der Instanz ist die Untergrenze für Download, Auswahl und Import.
const OTHER_SET = '01K80000000000000000000101';
function otherGameRows() { return packageRows().slice(0, 1).map(row => ({ ...row, id: OTHER_SET, keys: [{ source: 'demo-source', externalId: 'other-set', status: 'active' }], fields: { ...row.fields, code: { value: 'OTH', origin: 'demo-source' } } })); }
test('after the catalog folder was lost, an older signed package is refused, also for a game without package state', async () => {
  const { dataDir, imageDir, root, server, opts, unchanged } = await setup(); const db = await catalogDb(dataDir, cleanup); const packages = downloadedPackagesDir(dataDir);
  db.insert(catalogGame).values({ id: 'other-game', kind: 'full', enabled: true, updatedAt: 'now' }).run();
  const both = ['demo-game', 'other-game']; const run = { imageDir, dataDir, keysDir: testKeys, games: both, signal: opts.signal };
  // Spiel A aus 20261023.1, danach geht DATA_DIR/catalog/ verloren; übrig bleibt das Image 20261020.1.
  await publishTestPackage(root, { version: '20261023.1' });
  expect(await downloadPackage({ ...opts, floor: packageFloor(db) })).toMatchObject({ status: 'downloaded' });
  await importCurrentPackage(db, { ...run, games: ['demo-game'] });
  expect(packageFloor(db)).toBe('20261023.1');
  await rm(join(dataDir, 'catalog'), { recursive: true });
  // Der Wegweiser zeigt zurück auf ein echtes, signiertes 20261022.1, das nur Spiel B enthält.
  await publishTestPackage(root, { version: '20261022.1', games: { 'other-game': otherGameRows() } });
  await rejects(downloadPackage({ ...opts, keep: ['20261023.1'], floor: packageFloor(db) }), 'PACKAGE_OLDER'); await unchanged();
  expect(server.requests.at(-1)?.path).toBe('/catalog/v1/latest.json');
  // Liegt das ältere Paket trotzdem im Download-Ordner, wählen und lesen Auswahl und Import es nicht.
  await cp(join(root, '20261022.1'), join(packages, '20261022.1'), { recursive: true });
  expect(await currentPackageDir({ ...run, floor: packageFloor(db) })).toBeNull();
  await rejects(importCurrentPackage(db, run), 'PACKAGE_OLDER');
  await rejects(importPackage(db, join(packages, '20261022.1'), { games: both, keysDir: testKeys, signal: opts.signal }), 'PACKAGE_OLDER');
  expect(db.select().from(catalogPackageState).all().map(s => [s.gameId, s.version])).toEqual([['demo-game', '20261023.1']]);
  expect(db.select().from(catalogSet).all().map(s => s.id)).toEqual([SET_ID]);
  // Dieselbe Version wie die Grenze lädt und liest der Lauf nach dem Verlust erneut.
  await publishTestPackage(root, { version: '20261023.1' });
  expect(await downloadPackage({ ...opts, keep: ['20261023.1'], floor: packageFloor(db) })).toEqual({ status: 'downloaded', version: '20261023.1' });
  expect(await currentPackageDir({ ...run, floor: packageFloor(db) })).toMatchObject({ version: '20261023.1', origin: 'download' });
  db.update(catalogPackageState).set({ status: 'importing' }).run();
  expect(await importCurrentPackage(db, { ...run, games: ['demo-game'] })).toEqual({ version: '20261023.1', games: ['demo-game'] });
});

// Befund 3: ein beschädigter Download zählt nicht als vorhanden; der Lauf lädt dieselbe Version neu oder fällt zurück.
test('a downloaded package with a missing payload file is passed over and loaded again', async () => {
  const { dataDir, imageDir, root, server, opts } = await setup(); const db = await catalogDb(dataDir, cleanup); const packages = downloadedPackagesDir(dataDir);
  await publishTestPackage(root, { version: '20261021.1' });
  expect(await downloadPackage(opts)).toMatchObject({ status: 'downloaded' });
  await rm(join(packages, '20261021.1', 'ids.jsonl.gz'));
  expect(await currentPackageDir({ imageDir, dataDir, keysDir: testKeys })).toMatchObject({ dir: imageDir, version: '20261020.1', origin: 'image' });
  server.requests.length = 0;
  expect(await downloadPackage(opts)).toEqual({ status: 'downloaded', version: '20261021.1' });
  expect(server.requests.map(r => r.path)).toContain('/catalog/v1/20261021.1/ids.jsonl.gz');
  expect(await importCurrentPackage(db, { imageDir, dataDir, keysDir: testKeys, games: ['demo-game'], signal: opts.signal })).toEqual({ version: '20261021.1', games: ['demo-game'] });
});
test('verifying the bundled package without games works on a fresh, unmigrated data dir (Rauchtest k)', async () => {
  const { dataDir, imageDir, opts } = await setup(); const db = await openDatabase(dataDir); cleanup(() => closeDatabase(db));
  expect(await importCurrentPackage(db, { imageDir, dataDir, keysDir: testKeys, games: [], signal: opts.signal })).toMatchObject({ version: '20261020.1', games: [] });
});
test('a failing import falls back to the next valid package, never below the floor, and discards the damaged download', async () => {
  const { dataDir, imageDir, root, opts } = await setup(); const db = await catalogDb(dataDir, cleanup); const packages = downloadedPackagesDir(dataDir);
  const run = { imageDir, dataDir, keysDir: testKeys, games: ['demo-game'], signal: opts.signal };
  await publishTestPackage(root, { version: '20261021.1' }); await downloadPackage(opts);
  // Gleiche Größe ist unbekannt; die Datei liegt vor, aber mit falschem Inhalt. Erst der volle Hash im Import erkennt sie.
  await writeFile(join(packages, '20261021.1', 'LICENSE-DATA.md'), 'beschädigt');
  expect(await currentPackageDir(run)).toMatchObject({ version: '20261021.1', origin: 'download' });
  expect(await importCurrentPackage(db, run)).toEqual({ version: '20261020.1', games: ['demo-game'] });
  expect(await exists(join(packages, '20261021.1'))).toBe(false);
  expect(await downloadPackage({ ...opts, floor: packageFloor(db) })).toEqual({ status: 'downloaded', version: '20261021.1' });
  // Grenze 20261021.1 (Import begonnen): ein beschädigtes 20261021.1 fällt nicht auf das Image 20261020.1 zurück.
  db.update(catalogPackageState).set({ version: '20261021.1', status: 'importing' }).run();
  await writeFile(join(packages, '20261021.1', 'LICENSE-DATA.md'), 'beschädigt');
  await rejects(importCurrentPackage(db, run), 'CHECKSUM_INVALID');
  expect(db.select().from(catalogPackageState).get()).toMatchObject({ version: '20261021.1', status: 'importing' });
});
