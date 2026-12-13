import { Worker } from 'node:worker_threads';
import { once } from 'node:events';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { useCleanup, useTmpDir } from '../../../../../tests/helpers/tmp';
import { authRequest, setupCodeHeaders, startTestRuntime, validBody } from '../../../../../tests/helpers/auth';
import { POST } from './route';
import { scaled } from '../../../../../tests/helpers/time';
const tmp = useTmpDir(); const cleanup = useCleanup();
test('exhausted SQLite write timeout yields HTTP 503, then signup succeeds after release', async () => {
  const dir = tmp(); await startTestRuntime({ dir, cleanup, env: { CATALOG_UPDATE: 'false' } });
  const worker = new Worker(`const {parentPort,workerData}=require('node:worker_threads'); const Db=require('better-sqlite3'); const db=new Db(workerData); db.exec('BEGIN IMMEDIATE'); parentPort.postMessage('locked'); setTimeout(()=>{db.exec('COMMIT');db.close();},6500);`, { eval: true, workerData: join(dir, 'packbinder.sqlite') });
  cleanup(() => worker.terminate()); const exit = once(worker, 'exit'); await once(worker, 'message');
  const response = await POST(authRequest('/sign-up/email', { body: validBody('busy@example.test'), headers: setupCodeHeaders() }));
  expect(response.status).toBe(503); expect(await response.json()).toMatchObject({ code: 'DB_BUSY' });
  await exit;
  expect((await POST(authRequest('/sign-up/email', { body: validBody('busy@example.test'), headers: setupCodeHeaders() }))).status).toBe(200);
}, scaled(15_000));
