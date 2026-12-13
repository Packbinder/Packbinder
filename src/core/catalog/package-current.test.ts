import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { catalogDb, moduleFixture } from '../../../tests/helpers/catalog';
import * as games from '../modules/games';
import { testKeys, testPackage } from '../../../tests/helpers/catalog-package';
import { catalogGame } from '../db/schema/catalog';
import { loadConfig } from '../config';
import { currentPackageDir, downloadedPackagesDir, importPackage, packageDue } from './package-import';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.restoreAllMocks());
const signal = () => new AbortController().signal;
async function setup() {
  const dataDir = tmp(); const imageDir = join(tmp(), 'package'); const packages = downloadedPackagesDir(dataDir);
  return { dataDir, imageDir, packages, opts: { imageDir, dataDir, keysDir: testKeys } };
}
test('the newest valid package wins across image and downloads; the image wins a tie', async () => {
  const { dataDir, imageDir, packages, opts } = await setup();
  expect(packages).toBe(join(dataDir, 'catalog', 'packages'));
  expect(await currentPackageDir(opts)).toBeNull();
  await testPackage(imageDir, { version: '20261020.1' });
  expect(await currentPackageDir(opts)).toEqual({ dir: imageDir, version: '20261020.1', origin: 'image' });
  await testPackage(join(packages, '20261020.1'), { version: '20261020.1' });
  await testPackage(join(packages, '20261019.3'), { version: '20261019.3' });
  expect(await currentPackageDir(opts)).toMatchObject({ dir: imageDir, origin: 'image' });
  await testPackage(join(packages, '20261021.2'), { version: '20261021.2' });
  expect(await currentPackageDir(opts)).toEqual({ dir: join(packages, '20261021.2'), version: '20261021.2', origin: 'download' });
});
test.each(['foreign-key', 'name-mismatch', 'no-version-name', 'half'])('an invalid newer download (%s) never counts', async bad => {
  const { packages, imageDir, opts } = await setup(); await testPackage(imageDir, { version: '20261020.1' });
  if (bad === 'foreign-key') await testPackage(join(packages, '20261022.1'), { version: '20261022.1', key: 'foreign' });
  if (bad === 'name-mismatch') await testPackage(join(packages, '20261022.1'), { version: '20261023.1' });
  if (bad === 'no-version-name') await testPackage(join(packages, 'latest'), { version: '20261022.1' });
  if (bad === 'half') { await mkdir(join(packages, '20261022.1'), { recursive: true }); await writeFile(join(packages, '20261022.1', 'manifest.json'), '{"version":"20261022.1"}'); }
  expect(await currentPackageDir(opts)).toMatchObject({ dir: imageDir, version: '20261020.1', origin: 'image' });
});
test('packageDue sees a newer download after the image package was imported', async () => {
  vi.spyOn(games, 'gameModules').mockReturnValue([moduleFixture]);
  const { dataDir, imageDir, packages } = await setup(); const db = await catalogDb(dataDir, cleanup);
  db.update(catalogGame).set({ enabled: true }).run();
  const config = loadConfig({ DATA_DIR: dataDir, CATALOG_PACKAGE_DIR: imageDir, CATALOG_PUBLIC_KEYS: testKeys });
  await testPackage(imageDir, { version: '20261020.1' });
  expect(await packageDue(db, config)).toBe(true);
  await importPackage(db, imageDir, { games: ['demo-game'], keysDir: testKeys, signal: signal() });
  expect(await packageDue(db, config)).toBe(false);
  await testPackage(join(packages, '20261021.1'), { version: '20261021.1' });
  expect(await packageDue(db, config)).toBe(true);
  expect(await packageDue(db, { ...config, catalogPackage: false })).toBe(false);
});
