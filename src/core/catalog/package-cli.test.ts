import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { expect, test } from 'vitest';
import { useTmpDir } from '../../../tests/helpers/tmp';
import { scaled } from '../../../tests/helpers/time';
const tmp = useTmpDir();
test.each(['build', 'apply-register'])('%s rejects missing data/register directories before changing files', async command => {
  for (const invalid of ['missing-data', 'data-file', 'missing-registry', 'registry-file']) {
    const root = tmp(); const data = join(root, 'data');
    if (invalid === 'data-file') await writeFile(data, 'not a directory');
    if (invalid === 'missing-registry' || invalid === 'registry-file') await mkdir(data);
    if (invalid === 'registry-file') await writeFile(join(data, 'registry'), 'not a directory');
    const before = await readdir(root, { recursive: true });
    const result = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/catalog-package.ts', command, '--data', data,
      '--work', join(root, 'work'), '--out', join(root, 'out'), '--games', 'demo-game'],
    { env: { ...process.env, PACKBINDER_TEST_MODULES: '1' }, encoding: 'utf8' });
    expect(result.status, `${invalid}: ${result.stderr}`).toBe(1);
    expect(JSON.parse(result.stderr)).toMatchObject({ valid: false, message: expect.stringContaining('--data') });
    expect(await readdir(root, { recursive: true }), invalid).toEqual(before);
  }
}, scaled(30_000));
// Several serial tsx child processes need more than Vitest's 5s default on the shared runner.
test('documented CLI commands build, check, activate, seal, verify with fixed exit codes and test key', async () => {
  const data = tmp(); const work = tmp(); const out = tmp(); const env = { ...process.env, PACKBINDER_TEST_MODULES: '1' };
  await mkdir(join(data, 'registry'));
  execFileSync('git', ['init', '-q', data]); execFileSync('git', ['-C', data, '-c', 'core.hooksPath=/dev/null', '-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '--allow-empty', '-qm', 'baseline']);
  const cli = (script: string, args: string[]) => spawnSync(process.execPath, ['--import', 'tsx', `scripts/${script}.ts`, ...args], { env, encoding: 'utf8' });
  const build = cli('catalog-package', ['build', '--data', data, '--work', work, '--out', out, '--games', 'demo-game', '--deadline-minutes', '200', '--build-id', '7-1']); expect(build.status, build.stderr).toBe(0);
  expect(cli('catalog-package', ['activate', '--work', work]).status).toBe(1);
  expect(cli('catalog-package', ['apply-register', '--data', data, '--out', out]).status).toBe(0);
  const check = cli('catalog-check', ['--data', data, '--base', 'HEAD']); expect(check.status, check.stderr).toBe(0);
  expect(cli('catalog-package', ['activate', '--work', work]).status).toBe(0);
  const meta = JSON.parse(await readFile(join(out, 'build.json'), 'utf8'));
  const head = execFileSync('git', ['-C', data, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const sealArgs = ['seal', '--out', out, '--data', data, '--version', meta.version, '--data-commit', head, '--key-file', resolve('tests/fixtures/catalog-keys/test.key')];
  // Bau-Identität aus dem Bau-Job: falsche ID oder nur eine der beiden Angaben bricht vor der Signatur ab.
  for (const expected of [['--build-id', '8-1', '--content-hash', meta.contentHash], ['--build-id', '7-1']]) expect(cli('catalog-package', [...sealArgs, ...expected]).status).toBe(1);
  await expect(readFile(join(out, 'package', 'SHA256SUMS.sig'))).rejects.toThrow(/ENOENT/);
  const seal = cli('catalog-package', [...sealArgs, '--build-id', '7-1', '--content-hash', meta.contentHash]); expect(seal.status, seal.stderr).toBe(0);
  const verify = cli('catalog-package', ['verify', '--dir', join(out, 'package'), '--keys', resolve('tests/fixtures/catalog-keys/trusted')]); expect(verify.status, verify.stderr).toBe(0); expect(JSON.parse(verify.stdout).valid).toBe(true);
  expect(cli('catalog-package', ['verify', '--dir', tmp(), '--keys', resolve('tests/fixtures/catalog-keys/trusted')]).status).toBe(2);
}, scaled(30_000));


test.each(['0', '-1', 'NaN', 'Infinity'])('build rejects invalid deadline %s before creating a generation', async value => {
  const root = tmp(); const data = join(root, 'data'); await mkdir(join(data, 'registry'), { recursive: true });
  const result = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/catalog-package.ts', 'build', '--data', data,
    '--work', join(root, 'work'), '--out', join(root, 'out'), '--games', 'demo-game', '--deadline-minutes', value],
  { env: { ...process.env, PACKBINDER_TEST_MODULES: '1' }, encoding: 'utf8' });
  expect(result.status).toBe(1);
  expect(JSON.parse(result.stderr).message).toContain('--deadline-minutes');
  expect(await readdir(root)).toEqual(['data']);
});

test('probe CLI returns all recorded schema deviations as JSON with exit 1 and writes no database', async () => {
  const root = tmp(); const responses = resolve('modules/games/lorcana/fixtures/responses.json');
  for (const corrupt of [false, true]) {
    const hook = join(root, `fetch-${corrupt}.mjs`);
    await writeFile(hook, `import { readFileSync } from 'node:fs';
const responses = JSON.parse(readFileSync(${JSON.stringify(responses)}, 'utf8'));
const catalog = responses['https://lorcanajson.org/files/current/en/allCards.json'];
${corrupt ? "catalog.cards[0].fullName = 123; catalog.cards[1].foilTypes = []; catalog.sets[Object.keys(catalog.sets)[0]].name = 123;" : ''}
globalThis.fetch = async input => Response.json(responses[String(input)]);`);
    const result = spawnSync(process.execPath, ['--import', 'tsx', '--import', hook, 'scripts/catalog-package.ts', 'probe', '--games', 'lorcana', '--cache', join(root, 'cache')], { encoding: 'utf8' });
    expect(result.status, result.stderr).toBe(corrupt ? 1 : 0);
    const report = JSON.parse(result.stdout); expect(report.valid).toBe(!corrupt);
    if (corrupt) {
      expect(report.errors).toHaveLength(3);
      expect(report.errors.map((e: { path: unknown }) => e.path)).toEqual(expect.arrayContaining([['cards', 0, 'fullName'], ['cards', 1, 'foilTypes']]));
    }
    expect((await readdir(root, { recursive: true })).filter(file => /\.(sqlite|db)$/.test(file))).toEqual([]);
  }
}, scaled(10_000));
