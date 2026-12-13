import { chmodSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { loadConfig, type Config } from '../config';
import { AuthSecretUnreadableError, resolveAuthSecret } from './secret';

const tmp = useTmpDir();
const cleanup = useCleanup();
const cfg = (dataDir: string, overrides: Partial<Config> = {}): Config => ({ ...loadConfig({ DATA_DIR: dataDir }), ...overrides });

test('missing secret is generated once and reused', async () => {
  const dir = tmp();
  const a = await resolveAuthSecret(cfg(dir));
  const b = await resolveAuthSecret(cfg(dir));
  expect(a).toBe(b);
  expect(a.length).toBeGreaterThanOrEqual(43);
  expect(statSync(join(dir, 'auth-secret')).mode & 0o777).toBe(0o600);
});
test('env secret wins over file', async () => {
  const dir = tmp();
  writeFileSync(join(dir, 'auth-secret'), 'y'.repeat(43));
  expect(await resolveAuthSecret(cfg(dir, { authSecret: 'x'.repeat(32) }))).toBe('x'.repeat(32));
});
test('empty secret file stops the start', async () => {
  const dir = tmp();
  writeFileSync(join(dir, 'auth-secret'), '');
  await expect(resolveAuthSecret(cfg(dir))).rejects.toBeInstanceOf(AuthSecretUnreadableError);
});
test('unreadable secret file stops the start with a clear message', async () => {
  const dir = tmp();
  writeFileSync(join(dir, 'auth-secret'), 'z'.repeat(43));
  chmodSync(join(dir, 'auth-secret'), 0o000);
  cleanup(() => chmodSync(join(dir, 'auth-secret'), 0o600));
  await expect(resolveAuthSecret(cfg(dir))).rejects.toThrow(/auth-secret/);
});
