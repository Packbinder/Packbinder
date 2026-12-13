import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { collectionDb } from '../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { acquireInstanceLock } from '../db/lock';
import { collectionSnapshot } from '../db/schema/pricing';
import { runValueHistoryImportCli } from './value-history-import-cli';

// Befehl `import:value-history` (Spec Karten §3) gegen einen Test-Datenordner; Tage und Beträge sind erfunden.
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());
const day = (d: string, over: Record<string, unknown> = {}) => ({ day: d, cards: { valueMinor: 987654, pieces: 12 }, sealed: { valueMinor: 0, pieces: 0 }, costMinor: 555444, ...over });
async function setup(days: unknown[] = [day('2026-02-23'), day('2026-02-24')]) {
  const dir = tmp(); const d = await collectionDb(dir, cleanup);
  const file = join(dir, 'wertverlauf.json'); writeFileSync(file, JSON.stringify({ format: 'packbinder-value-history', version: 1, gameId: 'demo-game', currency: 'EUR', days }));
  const env = { DATA_DIR: dir, PACKBINDER_TEST_MODULES: '1' };
  const run = (...args: string[]) => runValueHistoryImportCli(['--to', 'c@example.test', '--file', file, ...args], env);
  const rows = () => d.db.select().from(collectionSnapshot).where(eq(collectionSnapshot.userId, 'c')).all().length;
  return { ...d, dir, file, env, run, rows };
}

test('dry run and run report only counts; a second run writes nothing new', async () => {
  const { run, rows } = await setup();
  const dry = await run('--dry-run');
  expect(dry).toEqual({ code: 0, output: { status: 'dry-run', counts: { days: 2, new: 2, rows: 2, existing: 0, later: 0, empty: 0 } } });
  expect(rows()).toBe(0);
  const done = await run();
  expect(done).toEqual({ code: 0, output: { status: 'imported', counts: { days: 2, new: 2, rows: 2, existing: 0, later: 0, empty: 0 } } });
  for (const text of ['987654', '555444', '2026-02-23', 'c@example.test']) expect(JSON.stringify([dry, done])).not.toContain(text);
  expect(rows()).toBe(2);
  expect((await run()).output).toMatchObject({ status: 'imported', counts: { new: 0, existing: 2 } });
  expect(rows()).toBe(2);
});

test('a running app aborts with exit 2; usage, missing or invalid file and unknown account abort with exit 1 and write nothing', async () => {
  const { dir, file, env, run, rows } = await setup([day('2026-02-23'), day('2026-02-24', { costMinor: -5 })]);
  const lock = await acquireInstanceLock(dir);
  expect(await run()).toMatchObject({ code: 1, output: { status: 'invalid-file', error: 'INVALID_FILE', line: 2, field: 'costMinor' } });
  writeFileSync(file, JSON.stringify({ format: 'packbinder-value-history', version: 1, gameId: 'demo-game', currency: 'EUR', days: [day('2026-02-23')] }));
  expect(await run()).toEqual({ code: 2, output: { status: 'app-running' } });
  await lock.release();
  expect(await runValueHistoryImportCli(['--file', file], env)).toMatchObject({ code: 1, output: { status: 'usage' } });
  expect(await runValueHistoryImportCli(['--to', 'c@example.test', '--file', join(dir, 'fehlt.json')], env)).toEqual({ code: 1, output: { status: 'no-file' } });
  expect(await runValueHistoryImportCli(['--to', 'niemand@example.test', '--file', file], env)).toEqual({ code: 1, output: { status: 'unknown-account' } });
  writeFileSync(file, '{ kein json');
  expect(await run()).toEqual({ code: 1, output: { status: 'invalid-file', error: 'INVALID_JSON', line: null, field: null } });
  expect(await runValueHistoryImportCli(['--to', 'c@example.test', '--file', file], { DATA_DIR: tmp(), PACKBINDER_TEST_MODULES: '1' })).toMatchObject({ code: 1 });
  expect(rows()).toBe(0);
});
