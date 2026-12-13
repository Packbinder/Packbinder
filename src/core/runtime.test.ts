import * as worker from './catalog/worker-client';
import { importPackage } from './catalog/package-import';
import { catalogGame, catalogPackageState, catalogItem } from './db/schema/catalog';
import { testPackage, testKeys, CARD_ID } from '../../tests/helpers/catalog-package';
import { createScheduler } from './jobs/scheduler';
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { sql, eq } from 'drizzle-orm';
import { expect, test, vi } from 'vitest';
import { useCleanup, useTmpDir } from '../../tests/helpers/tmp';
import { ConfigError } from './config';
import { openDatabase, closeDatabase } from './db/client';
import { acquireInstanceLock } from './db/lock';
import { startRuntime, getRuntime, stopRuntime } from './runtime';

const tmp = useTmpDir();
const cleanup = useCleanup();
test('starts with migrated database and shares the process-wide runtime', async () => {
  cleanup(stopRuntime);
  const runtime = await startRuntime({ DATA_DIR: tmp(), MIGRATIONS_DIR: resolve('drizzle') });
  expect(getRuntime()).toBe(runtime);
  expect(runtime.db.get(sql`SELECT count(*) AS n FROM job_run`)).toEqual({ n: 0 });
  expect(await startRuntime({})).toBe(runtime);
});
// Security-Check TCG-5: Endet der Prozess während eines Uploads, bleibt dessen Temp-Datei liegen; der nächste Start räumt sie weg.
test('start removes leftover upload files and nothing else in tmp', async () => {
  cleanup(stopRuntime);
  const dir = tmp(); mkdirSync(join(dir, 'tmp')); writeFileSync(join(dir, 'tmp', 'upload-0123abcd.tmp'), 'x'); writeFileSync(join(dir, 'tmp', 'other.tmp'), 'y');
  await startRuntime({ DATA_DIR: dir, MIGRATIONS_DIR: resolve('drizzle') });
  expect(existsSync(join(dir, 'tmp', 'upload-0123abcd.tmp'))).toBe(false);
  expect(existsSync(join(dir, 'tmp', 'other.tmp'))).toBe(true);
});
test('invalid configuration fails before acquiring a lock', async () => {
  await expect(startRuntime({ PORT: 'abc' })).rejects.toBeInstanceOf(ConfigError);
});
test('failed migration releases the lock and leaves no runtime', async () => {
  const dir = tmp();
  await expect(startRuntime({ DATA_DIR: dir, MIGRATIONS_DIR: tmp() })).rejects.toThrow();
  expect(() => getRuntime()).toThrow();
  const lock = await acquireInstanceLock(dir);
  cleanup(() => lock.release());
});
test('stopping releases the instance lock and closes the database', async () => {
  const dir = tmp();
  const runtime = await startRuntime({ DATA_DIR: dir, MIGRATIONS_DIR: resolve('drizzle') });
  await stopRuntime();
  expect(runtime.db.$client.open).toBe(false);
  expect(() => getRuntime()).toThrow();
  const lock = await acquireInstanceLock(dir);
  cleanup(() => lock.release());
  const db = await openDatabase(dir);
  cleanup(() => closeDatabase(db));
});
test('runtime answers the auth handler and keeps the generated secret', async () => {
  const dir = tmp();
  cleanup(stopRuntime);
  const runtime = await startRuntime({ DATA_DIR: dir, MIGRATIONS_DIR: resolve('drizzle') });
  const res = await runtime.auth.handler(new Request('http://localhost:3000/api/auth/get-session'));
  expect(res.status).toBe(200);
  expect(statSync(join(dir, 'auth-secret')).mode & 0o777).toBe(0o600);
});

test('stop holds lock and database until an abort-ignoring job really ends', async () => {
  const dir = tmp(); cleanup(stopRuntime);
  const runtime = await startRuntime({ DATA_DIR: dir, MIGRATIONS_DIR: resolve('drizzle') });
  let finish!: () => void; const pending = new Promise<void>(resolve => { finish = resolve; });
  await runtime.scheduler.drain();
  runtime.scheduler = createScheduler(runtime.db, { timezone: 'UTC' });
  runtime.scheduler.register({ id: 'blocking', cron: '17 4 * * *', scope: 'instance', catchUp: false, run: () => pending });
  const job = runtime.scheduler.runNow('blocking');
  await Promise.resolve();
  const stopped = stopRuntime();
  await expect(acquireInstanceLock(dir)).rejects.toThrow(/bereits/);
  expect(runtime.db.$client.open).toBe(true);
  finish(); await job; await stopped;
  const lock = await acquireInstanceLock(dir); await lock.release();
});

test('CATALOG_UPDATE=false resumes importing package after restart without sources', async () => {
  const dir = tmp(); const pkg = await testPackage(tmp()); cleanup(stopRuntime);
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1'); cleanup(() => vi.unstubAllEnvs()); cleanup(() => vi.restoreAllMocks());
  vi.spyOn(worker, 'runPackageInWorker').mockImplementation(async (games, signal) => {
    const db = getRuntime().db; return importPackage(db, pkg, { games, signal, keysDir: testKeys });
  });
  const env = { DATA_DIR: dir, MIGRATIONS_DIR: resolve('drizzle'), CATALOG_UPDATE: 'false', CATALOG_PACKAGE_DIR: pkg, CATALOG_PUBLIC_KEYS: testKeys };
  let rt = await startRuntime(env);
  rt.db.update(catalogGame).set({ enabled: true }).where(eq(catalogGame.id, 'demo-game')).run();
  rt.db.insert(catalogPackageState).values({ gameId: 'demo-game', version: '20261020.1', format: 'catalog/v1', status: 'importing', startedAt: 'now' }).run();
  await stopRuntime(); rt = await startRuntime(env); await rt.scheduler.idle();
  expect(rt.db.select().from(catalogPackageState).get()?.status).toBe('complete');
  expect(rt.db.select().from(catalogItem).get()?.id).toBe(CARD_ID);
  expect(rt.db.select().from(catalogGame).where(eq(catalogGame.id, 'demo-game')).get()?.lastSyncAt).toBeNull();
});
// Spec Erster Start §2: Jeder Start ohne Konto zeigt den Einrichtungscode im Log; mit Konto keine Datei und keine Zeile.
test('every start without an account logs the setup code; with an account the file goes away', async () => {
  cleanup(stopRuntime);
  const dir = tmp();
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  cleanup(() => warn.mockRestore());
  const codeLines = () => warn.mock.calls.map(c => String(c[0])).filter(line => line.startsWith('Packbinder: Einrichtungscode für das erste Konto: '));
  await startRuntime({ DATA_DIR: dir, MIGRATIONS_DIR: resolve('drizzle'), CATALOG_URL: 'off' });
  const code = (await import('node:fs')).readFileSync(join(dir, 'setup-code'), 'utf8').trim();
  expect(codeLines()).toEqual([`Packbinder: Einrichtungscode für das erste Konto: ${code} (auch in ${join(dir, 'setup-code')})`]);
  await stopRuntime();
  await startRuntime({ DATA_DIR: dir, MIGRATIONS_DIR: resolve('drizzle'), CATALOG_URL: 'off' });
  expect(codeLines()).toHaveLength(2);
  expect(codeLines()[1]).toContain(code);
  getRuntime().db.$client.prepare("INSERT INTO user (id, name, email, email_verified, created_at, updated_at, role, country) VALUES ('u1', 'A', 'a@x.de', 1, 0, 0, 'admin', 'DE')").run();
  getRuntime().db.$client.prepare("INSERT INTO account (id, account_id, provider_id, user_id, password, created_at, updated_at) VALUES ('a1', 'u1', 'credential', 'u1', 'x', 0, 0)").run();
  await stopRuntime();
  await startRuntime({ DATA_DIR: dir, MIGRATIONS_DIR: resolve('drizzle'), CATALOG_URL: 'off' });
  expect(codeLines()).toHaveLength(2);
  expect(existsSync(join(dir, 'setup-code'))).toBe(false);
});
test('an invalid setup-code file stops the start and releases the lock', async () => {
  const dir = tmp();
  await startRuntime({ DATA_DIR: dir, MIGRATIONS_DIR: resolve('drizzle'), CATALOG_URL: 'off' }).then(stopRuntime);
  writeFileSync(join(dir, 'setup-code'), 'kaputt');
  await expect(startRuntime({ DATA_DIR: dir, MIGRATIONS_DIR: resolve('drizzle'), CATALOG_URL: 'off' })).rejects.toThrow(/setup-code ist nicht lesbar oder ungültig/);
  expect(() => getRuntime()).toThrow();
  const lock = await acquireInstanceLock(dir);
  await lock.release();
});
