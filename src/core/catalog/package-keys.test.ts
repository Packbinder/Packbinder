import { execFileSync, spawnSync } from 'node:child_process';
import { access, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { expect, test } from 'vitest';
import { useTmpDir } from '../../../tests/helpers/tmp';
import { scaled } from '../../../tests/helpers/time';
import { verifySignature } from './package-format';
import { generateSigningKey } from './package-keys';
const tmp = useTmpDir();
const exists = (path: string) => access(path).then(() => true, () => false);
const keygen = (args: string[]) => spawnSync(process.execPath, ['--import', 'tsx', 'scripts/catalog-package.ts', 'keygen', ...args], { encoding: 'utf8' });
function gitRepo(dir: string) {
  execFileSync('git', ['init', '-q', dir]);
}

test('keygen CLI writes an Ed25519 pair: private 0600, public in catalog/keys format, private key never printed', async () => {
  const out = join(tmp(), 'keys');
  const result = keygen(['--out', out, '--name', 'catalog-signing-2026-10-31']);
  expect(result.status, result.stderr).toBe(0);
  const privatePath = join(out, 'catalog-signing-2026-10-31.key'); const publicPath = join(out, 'catalog-signing-2026-10-31.pub');
  expect(JSON.parse(result.stdout)).toEqual({ publicKey: publicPath, privateKey: privatePath });
  expect((await stat(privatePath)).mode & 0o777).toBe(0o600);
  const privatePem = await readFile(privatePath, 'utf8'); const publicPem = await readFile(publicPath, 'utf8');
  // PKCS8 privat, SPKI-PEM öffentlich wie catalog/keys/*.pub (dort derselbe Export).
  const privateObject = createPrivateKey({ key: privatePem, format: 'pem' }); expect(privateObject.asymmetricKeyType).toBe('ed25519');
  expect(privateObject.export({ type: 'pkcs8', format: 'pem' })).toBe(privatePem);
  expect(createPublicKey(privateObject).export({ type: 'spki', format: 'pem' })).toBe(publicPem);
  for (const file of (await readdir('catalog/keys')).filter(f => f.endsWith('.pub'))) {
    const committed = await readFile(join('catalog/keys', file), 'utf8');
    expect(createPublicKey(committed).export({ type: 'spki', format: 'pem' }), file).toBe(committed);
  }
  for (const line of privatePem.split('\n').filter(l => l && !l.startsWith('-----'))) {
    expect(result.stdout).not.toContain(line); expect(result.stderr).not.toContain(line);
  }
  // Dieselbe Prüfung wie Instanz und verify: Signatur mit dem privaten, Vertrauensanker ist die .pub-Datei.
  const bytes = Buffer.from('sums\n');
  expect(await verifySignature(bytes, sign(null, bytes, Buffer.from(privatePem)), out)).toBe(true);
}, scaled(10_000));

test('keygen refuses every output inside a Git worktree, also where .gitignore would ignore the key', async () => {
  const repo = tmp(); gitRepo(repo);
  await writeFile(join(repo, '.gitignore'), '*.key\nsecret/\n');
  const before = await readdir(repo);
  for (const outDir of [repo, join(repo, 'keys'), join(repo, 'nested', 'keys'), join(repo, 'secret', 'keys')]) {
    await expect(generateSigningKey({ outDir, name: 'catalog-signing-x' }), outDir).rejects.toThrow(/Git-Repo/);
  }
  expect(await readdir(repo)).toEqual(before);
  expect(await exists(join(repo, 'nested'))).toBe(false); expect(await exists(join(repo, 'secret'))).toBe(false);
});

test('keygen ignores Git environment variables that would hide the worktree', async () => {
  const repo = tmp(); gitRepo(repo); const saved = { ...process.env };
  try {
    for (const env of [{ GIT_DIR: join(repo, 'missing.git') }, { GIT_CEILING_DIRECTORIES: repo }, { GIT_WORK_TREE: tmp(), GIT_DIR: join(tmp(), '.git') }]) {
      Object.assign(process.env, env);
      await expect(generateSigningKey({ outDir: join(repo, 'keys'), name: 'catalog-signing-x' }), JSON.stringify(env)).rejects.toThrow(/Git-Repo/);
      for (const key of Object.keys(env)) delete process.env[key];
    }
  } finally { process.env = saved; }
  expect(await exists(join(repo, 'keys'))).toBe(false);
});

test('keygen CLI inside the app checkout fails before writing and names no key material', async () => {
  const out = join('catalog', 'keys');
  const before = await readdir(out);
  const result = keygen(['--out', out, '--name', 'catalog-signing-test-only']);
  expect(result.status).toBe(1);
  expect(JSON.parse(result.stderr).message).toMatch(/Git-Repo/);
  expect(await readdir(out)).toEqual(before);
}, scaled(10_000));

test('keygen never overwrites an existing key and rejects names that are not plain file names', async () => {
  const out = tmp(); await mkdir(out, { recursive: true });
  await writeFile(join(out, 'catalog-signing-a.pub'), 'existing');
  await expect(generateSigningKey({ outDir: out, name: 'catalog-signing-a' })).rejects.toThrow(/existiert/);
  expect(await readFile(join(out, 'catalog-signing-a.pub'), 'utf8')).toBe('existing');
  expect(await exists(join(out, 'catalog-signing-a.key'))).toBe(false);
  for (const name of ['', '../x', 'a/b', '.hidden', 'Name Mit Leer']) await expect(generateSigningKey({ outDir: out, name })).rejects.toThrow(/--name/);
});
