import { chmodSync } from 'node:fs';
import { resolve } from 'node:path';
import { sql } from 'drizzle-orm';
import { expect, test } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { spawnDatabaseProcess } from '../../../tests/helpers/child';
import { acquireInstanceLock, DataDirNotWritableError, InstanceLockedError } from './lock';
import { openDatabase, closeDatabase } from './client';
import { runMigrations } from './migrate';

const tmp = useTmpDir();
const cleanup = useCleanup();
test('second process is refused, then allowed after SIGKILL', async () => {
  const dir = tmp();
  const holder = spawnDatabaseProcess(dir, 'hold');
  cleanup(async () => { if (holder.child.exitCode === null && holder.child.signalCode === null) { holder.child.kill('SIGKILL'); await holder.exited; } });
  await holder.ready;
  await expect(acquireInstanceLock(dir)).rejects.toBeInstanceOf(InstanceLockedError);
  holder.child.kill('SIGKILL');
  await holder.exited;
  const lock = await acquireInstanceLock(dir);
  cleanup(() => lock.release());
});
test('release allows a subsequent instance', async () => {
  const dir = tmp();
  const lock = await acquireInstanceLock(dir);
  await lock.release();
  await lock.release();
  const next = await acquireInstanceLock(dir);
  cleanup(() => next.release());
});
test('not writable directory fails clearly before locking', async () => {
  const dir = tmp();
  chmodSync(dir, 0o500);
  cleanup(() => chmodSync(dir, 0o700));
  await expect(acquireInstanceLock(dir)).rejects.toBeInstanceOf(DataDirNotWritableError);
});
test('worker connection can read and write while the instance lock is held', async () => {
  const dir = tmp();
  const lock = await acquireInstanceLock(dir);
  cleanup(() => lock.release());
  const main = await openDatabase(dir);
  cleanup(() => closeDatabase(main));
  await runMigrations(main, { migrationsDir: resolve('drizzle') });
  const worker = await openDatabase(dir);
  cleanup(() => closeDatabase(worker));
  worker.run(sql`INSERT INTO instance_meta (key, value) VALUES ('k', 'v')`);
  expect(main.get(sql`SELECT value FROM instance_meta WHERE key = 'k'`)).toEqual({ value: 'v' });
});
