// Übung Schlüsselwechsel (Plan M6 R5.3, ADR 0002 Fälle 14 und 14a): zwei frisch erzeugte Testschlüssel, nichts festgeschrieben.
import { copyFile, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { testPackage } from '../../../tests/helpers/catalog-package';
import { catalogServer, publishTestPackage } from '../../../tests/helpers/catalog-server';
import { moduleFixture } from '../../../tests/helpers/catalog';
import * as games from '../modules/games';
import { generateSigningKey } from './package-keys';
import { verifyPackage } from './package-verify';
import { downloadPackage } from './package-download';
import { downloadedPackagesDir } from './package-import';
import { activateGeneration, applyRegisterChanges, buildPackage, sealPackage } from './package-build';
import { compareVersion } from './package-format';
const tmp = useTmpDir(); const cleanup = useCleanup(); afterEach(() => vi.restoreAllMocks());

async function rotation() {
  const secret = tmp();
  const oldKey = await generateSigningKey({ outDir: secret, name: 'catalog-signing-old' });
  const newKey = await generateSigningKey({ outDir: secret, name: 'catalog-signing-new' });
  // Vertrauensanker wie catalog/keys: beide .pub und revoked.txt mit Kopfzeile.
  const keysDir = tmp();
  for (const key of [oldKey, newKey]) await copyFile(key.publicKey, join(keysDir, basename(key.publicKey)));
  await writeFile(join(keysDir, 'revoked.txt'), '# Gesperrte Schlüssel: ein Dateiname pro Zeile.\n');
  return { oldKey, newKey, keysDir };
}
async function accepted(dir: string, keysDir: string) { const result = await verifyPackage(dir, keysDir); await result.cleanup(); return result.manifest; }
async function rejected(dir: string, keysDir: string) { await expect(verifyPackage(dir, keysDir)).rejects.toMatchObject({ code: 'SIGNATURE_INVALID' }); }

test('planned rotation: while both keys ship, both packages verify; without the old key its packages are rejected', async () => {
  const { oldKey, newKey, keysDir } = await rotation();
  const oldPackage = await testPackage(join(tmp(), 'old'), { version: '20261030.1', keyFile: oldKey.privateKey });
  const newPackage = await testPackage(join(tmp(), 'new'), { version: '20261031.1', keyFile: newKey.privateKey });
  expect((await accepted(newPackage, keysDir)).version).toBe('20261031.1');
  expect((await accepted(oldPackage, keysDir)).version).toBe('20261030.1');
  await rm(join(keysDir, basename(oldKey.publicKey)));
  await rejected(oldPackage, keysDir);
  expect((await accepted(newPackage, keysDir)).version).toBe('20261031.1');
});

test('emergency: the old key in revoked.txt is rejected even though its .pub is still present, also by the download', async () => {
  const { oldKey, newKey, keysDir } = await rotation();
  await writeFile(join(keysDir, 'revoked.txt'), `# Gesperrte Schlüssel: ein Dateiname pro Zeile.\n${basename(oldKey.publicKey)}\n`);
  expect(await readdir(keysDir)).toContain(basename(oldKey.publicKey));
  await rejected(await testPackage(join(tmp(), 'old'), { version: '20261031.1', keyFile: oldKey.privateKey }), keysDir);

  const root = tmp(); const dataDir = tmp(); const server = await catalogServer(root, cleanup);
  const imageDir = await testPackage(join(tmp(), 'image'), { version: '20261020.1', keyFile: newKey.privateKey });
  const opts = { url: server.url, dataDir, imageDir, keysDir, appVersion: '9.9.9', signal: new AbortController().signal };
  await publishTestPackage(root, { version: '20261031.1', keyFile: oldKey.privateKey });
  await expect(downloadPackage(opts)).rejects.toMatchObject({ code: 'SIGNATURE_INVALID' });
  expect(server.requests.map(r => r.path)).not.toContain('/catalog/v1/20261031.1/manifest.json');
  expect(await readdir(downloadedPackagesDir(dataDir)).catch(() => [])).toEqual([]);
  // Dasselbe Paket mit dem neuen Schlüssel nimmt die Instanz an.
  await publishTestPackage(root, { version: '20261031.2', keyFile: newKey.privateKey });
  expect(await downloadPackage(opts)).toEqual({ status: 'downloaded', version: '20261031.2' });
});

test('forced seal of unchanged content: higher version, new signature, same contentHash', async () => {
  vi.spyOn(games, 'gameModules').mockReturnValue([moduleFixture]);
  const { oldKey, newKey, keysDir } = await rotation();
  const dataDir = tmp(); const workDir = tmp(); const noNetwork: typeof fetch = async () => { throw new Error('No network allowed'); };
  async function run(outDir: string, publishedDir?: string) {
    const built = await buildPackage({ games: ['demo-game'], dataDir, workDir, outDir, publishedDir, fetchImpl: noNetwork });
    await applyRegisterChanges({ dataDir, outDir }); await activateGeneration({ workDir, dataDir });
    return built;
  }
  const firstOut = tmp(); const first = await run(firstOut);
  await sealPackage({ outDir: firstOut, version: first.version, dataCommit: 'first', signingKeyFile: oldKey.privateKey });
  const secondOut = tmp(); const second = await run(secondOut, join(firstOut, 'package'));
  // build.yml versiegelt das nur mit force-seal; die Version zählt der Bau trotzdem hoch.
  expect(second.status.packageChanged).toBe(false);
  expect(compareVersion(second.version, first.version)).toBeGreaterThan(0);
  await sealPackage({ outDir: secondOut, version: second.version, dataCommit: 'second', signingKeyFile: newKey.privateKey });
  await rm(join(keysDir, basename(oldKey.publicKey)));
  const manifest = await accepted(join(secondOut, 'package'), keysDir);
  expect(manifest).toMatchObject({ version: second.version, contentHash: first.contentHash });
  await rejected(join(firstOut, 'package'), keysDir);
  expect(await readFile(join(secondOut, 'package', 'SHA256SUMS.sig'))).not.toEqual(await readFile(join(firstOut, 'package', 'SHA256SUMS.sig')));
});

test('emergency exercise (Fall 14a) in runbook order: app CI and seal verify stay green, the old key ends up revoked', async () => {
  vi.spyOn(games, 'gameModules').mockReturnValue([moduleFixture]);
  const { oldKey, newKey } = await rotation();
  // catalog/keys auf App-main vor dem Vorfall: nur der alte Schlüssel, leeres revoked.txt.
  const appKeys = tmp(); await copyFile(oldKey.publicKey, join(appKeys, basename(oldKey.publicKey)));
  await writeFile(join(appKeys, 'revoked.txt'), '# Gesperrte Schlüssel: ein Dateiname pro Zeile.\n');
  const dataDir = tmp(); const workDir = tmp(); const noNetwork: typeof fetch = async () => { throw new Error('No network allowed'); };
  // Ein Lauf von build.yml: Bau, Register, Aktivieren, Seal mit dem Secret, dann `Verify sealed package` gegen catalog/keys.
  async function dataRun(signingKeyFile: string, publishedDir?: string) {
    const outDir = tmp(); const built = await buildPackage({ games: ['demo-game'], dataDir, workDir, outDir, publishedDir, fetchImpl: noNetwork });
    await applyRegisterChanges({ dataDir, outDir }); await activateGeneration({ workDir, dataDir });
    await sealPackage({ outDir, version: built.version, dataCommit: 'synthetic', signingKeyFile });
    await accepted(join(outDir, 'package'), appKeys);
    return join(outDir, 'package');
  }
  // App-CI (ci.yml): prüft das ausgelieferte Paket (`package`) gegen catalog/keys des PR- bzw. Tag-Stands.
  const appCi = async (delivered: string) => (await accepted(delivered, appKeys)).version;
  const onlyKey = async (key: { publicKey: string }) => { const dir = tmp(); await copyFile(key.publicKey, join(dir, basename(key.publicKey))); return dir; };
  let delivered = await dataRun(oldKey.privateKey); const before = await appCi(delivered);

  // 1. Neue .pub zusätzlich auf main; das ausgelieferte Paket trägt noch die alte Signatur.
  await copyFile(newKey.publicKey, join(appKeys, basename(newKey.publicKey)));
  expect(await appCi(delivered)).toBe(before);
  // Die Falle der alten Reihenfolge: Ohne den alten Schlüssel würde die App-CI jetzt rot.
  await rejected(delivered, await onlyKey(newKey));
  // 2. Der Betrieb ersetzt das Secret.
  const secret = newKey.privateKey;
  // 3. force-seal mit app-commit auf den Stand aus 1 (Verify sealed package prüft gegen beide Schlüssel).
  delivered = await dataRun(secret, delivered);
  const resealed = await appCi(delivered); expect(compareVersion(resealed, before)).toBeGreaterThan(0);
  // 4. Das ausgelieferte Paket trägt die neue Signatur.
  expect((await accepted(delivered, await onlyKey(newKey))).version).toBe(resealed);
  await rejected(delivered, await onlyKey(oldKey));
  // 5. Alten Schlüssel entfernen, in revoked.txt eintragen, Pflicht-Release: die CI des Tags bleibt grün.
  await rm(join(appKeys, basename(oldKey.publicKey)));
  await writeFile(join(appKeys, 'revoked.txt'), `# Gesperrte Schlüssel: ein Dateiname pro Zeile.\n${basename(oldKey.publicKey)}\n`);
  expect(await appCi(delivered)).toBe(resealed);
  // Ein Paket mit dem kompromittierten Schlüssel lehnt das Release ab, auch wenn dessen .pub zurückkäme.
  await copyFile(oldKey.publicKey, join(appKeys, basename(oldKey.publicKey)));
  await rejected(await testPackage(join(tmp(), 'attacker'), { version: '20991231.1', keyFile: oldKey.privateKey }), appKeys);
});
