import { chmodSync, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, test } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { loadConfig, type Config } from '../config';
import { closeDatabase, openDatabase, type Db } from '../db/client';
import { runMigrations } from '../db/migrate';
import {
  SETUP_CODE_ALPHABET, SetupCodeUnreadableError, checkSetupCode, consumeSetupCode, ensureSetupCode, readSetupCode,
} from './setup-code';

const tmp = useTmpDir();
const cleanup = useCleanup();
const cfg = (dataDir: string): Config => loadConfig({ DATA_DIR: dataDir });
const file = (dir: string) => join(dir, 'setup-code');

async function db(dir: string): Promise<Db> {
  const opened = await openDatabase(dir);
  cleanup(() => closeDatabase(opened));
  await runMigrations(opened, { migrationsDir: resolve('drizzle') });
  return opened;
}
function addUser(d: Db) {
  d.$client.prepare("INSERT INTO user (id, name, email, email_verified, created_at, updated_at, role, country) VALUES ('u1', 'A', 'a@x.de', 1, 0, 0, 'admin', 'DE')").run();
}

test('an empty instance gets a 0600 file; the next call returns the same code', async () => {
  const dir = tmp(); const d = await db(dir);
  const code = ensureSetupCode(cfg(dir), d);
  expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  expect(statSync(file(dir)).mode & 0o777).toBe(0o600);
  expect(ensureSetupCode(cfg(dir), d)).toBe(code);
  expect(readSetupCode(cfg(dir))).toBe(code);
});
test('the code uses only the alphabet without I, O, 0 and 1, twelve characters', async () => {
  expect(SETUP_CODE_ALPHABET).toBe('ABCDEFGHJKLMNPQRSTUVWXYZ23456789');
  const seen = new Set<string>();
  for (let i = 0; i < 20; i++) {
    const dir = tmp(); const d = await db(dir);
    const code = ensureSetupCode(cfg(dir), d)!.replaceAll('-', '');
    expect(code).toHaveLength(12);
    for (const c of code) expect(SETUP_CODE_ALPHABET).toContain(c);
    seen.add(code);
  }
  expect(seen.size).toBe(20);
});
test('an instance with accounts gets no code and loses a leftover file', async () => {
  const dir = tmp(); const d = await db(dir);
  ensureSetupCode(cfg(dir), d);
  addUser(d);
  expect(ensureSetupCode(cfg(dir), d)).toBeNull();
  expect(existsSync(file(dir))).toBe(false);
  expect(ensureSetupCode(cfg(dir), d)).toBeNull();
});
test('the check normalizes case, spaces and dashes', async () => {
  const dir = tmp(); const d = await db(dir);
  const code = ensureSetupCode(cfg(dir), d)!;
  expect(checkSetupCode(cfg(dir), code)).toBe(true);
  expect(checkSetupCode(cfg(dir), code.toLowerCase())).toBe(true);
  expect(checkSetupCode(cfg(dir), code.replaceAll('-', ''))).toBe(true);
  expect(checkSetupCode(cfg(dir), ` ${code.replaceAll('-', ' ')} `)).toBe(true);
});
test('a wrong, empty or missing code fails; a missing file fails', async () => {
  const dir = tmp(); const d = await db(dir);
  const code = ensureSetupCode(cfg(dir), d)!;
  const wrong = code.replace(/^./, c => (c === 'A' ? 'B' : 'A'));
  expect(checkSetupCode(cfg(dir), wrong)).toBe(false);
  expect(checkSetupCode(cfg(dir), '')).toBe(false);
  expect(checkSetupCode(cfg(dir), null)).toBe(false);
  expect(checkSetupCode(cfg(dir), `${code}A`)).toBe(false);
  consumeSetupCode(cfg(dir));
  expect(existsSync(file(dir))).toBe(false);
  expect(readSetupCode(cfg(dir))).toBeNull();
  expect(checkSetupCode(cfg(dir), code)).toBe(false);
  consumeSetupCode(cfg(dir));
});
test('an invalid file stops the start with a clear message; the check treats it as wrong', async () => {
  const dir = tmp(); const d = await db(dir);
  writeFileSync(file(dir), 'IOIO-0101-xxxx', { mode: 0o600 });
  expect(() => ensureSetupCode(cfg(dir), d)).toThrow(SetupCodeUnreadableError);
  expect(() => ensureSetupCode(cfg(dir), d)).toThrow(/setup-code ist nicht lesbar oder ungültig: Datei löschen/);
  expect(checkSetupCode(cfg(dir), 'IOIO-0101-xxxx')).toBe(false);
  writeFileSync(file(dir), '');
  expect(() => ensureSetupCode(cfg(dir), d)).toThrow(SetupCodeUnreadableError);
});
test('an unreadable file stops the start', async () => {
  const dir = tmp(); const d = await db(dir);
  ensureSetupCode(cfg(dir), d);
  const code = readFileSync(file(dir), 'utf8').trim();
  chmodSync(file(dir), 0o000);
  cleanup(() => chmodSync(file(dir), 0o600));
  // Als root greift 0000 nicht; dann ist die Datei lesbar und gültig.
  if (process.getuid?.() === 0) return;
  expect(() => ensureSetupCode(cfg(dir), d)).toThrow(SetupCodeUnreadableError);
  expect(checkSetupCode(cfg(dir), code)).toBe(false);
});
