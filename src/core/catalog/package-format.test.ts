import { readFile, mkdtemp, copyFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { sign } from 'node:crypto';
import { expect, test } from 'vitest';
import { compareVersion, manifestSchema, packageEntrySchema, verifySignature } from './package-format';
import { useCleanup } from '../../../tests/helpers/tmp';
import { rm } from 'node:fs/promises';
const cleanup = useCleanup();
test('versions compare numeric sequences and manifest rejects unsupported format', () => {
  expect(compareVersion('20261020.10', '20261020.9')).toBeGreaterThan(0);
  expect(compareVersion('20261019.99', '20261020.1')).toBeLessThan(0);
  expect(() => compareVersion('bad', '20261020.1')).toThrow();
  expect(manifestSchema.safeParse({ format: 2 }).success).toBe(false);
  expect(packageEntrySchema.safeParse({ id: 'l_bad', kind: 'card' }).success).toBe(false);
});
test('only trusted non-revoked Ed25519 public keys verify the exact bytes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'package-keys-')); cleanup(() => rm(dir, { recursive: true, force: true }));
  const key = await readFile(resolve('tests/fixtures/catalog-keys/test.key'));
  const bytes = Buffer.from('exact checksums\n'); const sig = sign(null, bytes, key);
  await copyFile('tests/fixtures/catalog-keys/test.pub', join(dir, 'test.pub'));
  expect(await verifySignature(bytes, sig, dir)).toBe(true);
  expect(await verifySignature(Buffer.from('changed'), sig, dir)).toBe(false);
  expect(await verifySignature(bytes, sign(null, bytes, await readFile('tests/fixtures/catalog-keys/foreign.key')), dir)).toBe(false);
  await writeFile(join(dir, 'revoked.txt'), 'test.pub\n');
  expect(await verifySignature(bytes, sig, dir)).toBe(false);
});
