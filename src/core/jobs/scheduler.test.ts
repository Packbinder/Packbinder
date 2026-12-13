import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { resolve } from 'node:path';
import { sql } from 'drizzle-orm';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { openDatabase, closeDatabase, type Db } from '../db/client';
import { runMigrations } from '../db/migrate';
import { createScheduler, lastRun, lastSuccessfulRun, type Scheduler } from './scheduler';

const tmp = useTmpDir();
const cleanup = useCleanup();
let db: Db;
let s: Scheduler;
let count: number;
beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-10-18T03:00:00Z')); // 05:00 Europe/Berlin
  db = await openDatabase(tmp());
  cleanup(() => closeDatabase(db));
  await runMigrations(db, { migrationsDir: resolve('drizzle') });
  s = createScheduler(db, { timezone: 'Europe/Berlin', now: () => new Date() });
  cleanup(() => s.stop());
  count = 0;
  s.register({ id: 'daily', cron: '17 4 * * *', scope: 'instance', catchUp: true, run: async () => { count++; } });
});
afterEach(() => vi.useRealTimers());
function success(at: string) {
  db.run(sql`INSERT INTO job_run (job_id, started_at, finished_at, status) VALUES ('daily', ${at}, ${at}, 'ok')`);
}
test('run is logged with ok', async () => {
  expect(await s.runNow('daily')).toEqual({ status: 'ok' });
  expect(await lastSuccessfulRun(db, 'daily')).toEqual(new Date());
  expect(await lastRun(db, 'daily')).toMatchObject({ status: 'ok', message: '{}'  });
});
test('error is logged, not thrown', async () => {
  s.register({ id: 'bad', cron: '19 4 * * *', scope: 'instance', catchUp: false, run: async () => { throw new Error('kaputt'); } });
  expect(await s.runNow('bad')).toMatchObject({ status: 'error', error: { code: 'INTERNAL' } });
  expect(await lastRun(db, 'bad')).toMatchObject({ status: 'error', message: JSON.stringify({ code: 'INTERNAL', message: 'kaputt' }) });
  expect(await lastSuccessfulRun(db, 'bad')).toBeNull();
});
test('scheduled time triggers exactly one run, none after stop', async () => {
  vi.setSystemTime(new Date('2026-10-18T02:16:00Z'));
  success('2026-10-17T02:17:00.000Z');
  await s.start();
  await s.idle();
  await vi.advanceTimersByTimeAsync(2 * 60_000);
  expect(count).toBe(1);
  s.stop();
  await vi.advanceTimersByTimeAsync(24 * 3_600_000);
  expect(count).toBe(1);
});
test('missed slot is caught up exactly once, even when start is repeated', async () => {
  success('2026-10-13T02:17:00.000Z');
  await s.start();
  await s.idle();
  await s.start();
  await s.idle();
  expect(count).toBe(1);
});
test('slot missed after an earlier manual success is caught up', async () => {
  success('2026-10-18T01:30:00.000Z');
  await s.start();
  await s.idle();
  expect(count).toBe(1);
});
test('no catch-up when the last slot succeeded', async () => {
  success('2026-10-18T02:17:00.000Z');
  await s.start();
  await s.idle();
  expect(count).toBe(0);
});
test('first start without any success runs once', async () => {
  await s.start();
  await s.idle();
  expect(count).toBe(1);
});
test('runNow during a running job is skipped', async () => {
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  s.register({ id: 'slow', cron: '19 4 * * *', scope: 'instance', catchUp: false, run: () => pending });
  const first = s.runNow('slow');
  expect(await s.runNow('slow')).toEqual({ status: 'skipped', reason: 'running' });
  finish();
  expect(await first).toEqual({ status: 'ok' });
});
test('cron and catch-up share the manual-run lock', async () => {
  vi.setSystemTime(new Date('2026-10-18T02:16:00Z'));
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  let runs = 0;
  s.register({ id: 'slow', cron: '17 4 * * *', scope: 'instance', catchUp: true, run: async () => { runs++; await pending; } });
  const manual = s.runNow('slow');
  await s.start();
  await vi.advanceTimersByTimeAsync(2 * 60_000);
  expect(runs).toBe(1);
  finish();
  expect(await manual).toEqual({ status: 'ok' });
});
test('job left running by a crash is marked error on start', async () => {
  db.run(sql`INSERT INTO job_run (job_id, started_at, status) VALUES ('nocatch', '2026-10-17T00:00:00Z', 'running')`);
  await s.start();
  await s.idle();
  expect(await lastRun(db, 'nocatch')).toMatchObject({ status: 'error', message: expect.stringMatching(/abgebrochen/) });
});
test('catch-up respects the timezone across the winter-time switch', async () => {
  vi.setSystemTime(new Date('2026-10-25T03:30:00Z')); // 04:30 CET, slot at 03:17Z
  success('2026-10-25T02:30:00.000Z');
  await s.start();
  await s.idle();
  expect(count).toBe(1);
});

test('schedule false permits manual input/results, but never schedules or catches up', async () => {
  s.register({ id: 'disabled', cron: '17 4 * * *', scope: 'instance', catchUp: true, schedule: false, run: async ctx => ctx.input });
  await s.start(); await s.idle();
  expect(await lastRun(db, 'disabled')).toBeNull();
  expect(await s.runNow('disabled', { gameId: 'test' })).toEqual({ status: 'ok', result: { gameId: 'test' } });
});
test('start returns while catch-up is still running and drain waits even if abort is ignored', async () => {
  let finish!: () => void; let signal!: AbortSignal; let began!: () => void;
  const started = new Promise<void>(resolve => { began = resolve; });
  const pending = new Promise<void>(resolve => { finish = resolve; });
  s.register({ id: 'background', cron: '17 4 * * *', scope: 'instance', catchUp: true, run: async ctx => { signal = ctx.signal; began(); await pending; } });
  await s.start(); await started; expect(signal.aborted).toBe(false);
  let drained = false; const drain = s.drain().then(() => { drained = true; });
  await Promise.resolve(); expect(signal.aborted).toBe(true); expect(drained).toBe(false);
  expect(await s.runNow('background')).toEqual({ status: 'skipped', reason: 'stopping' });
  finish(); await drain; expect(drained).toBe(true);
  expect(await lastRun(db, 'background')).toMatchObject({ status: 'error', message: expect.stringContaining('abgebrochen beim Stopp') });
});
test('job-specific due check overrides global success and source error code survives', async () => {
  s.register({ id: 'per-game', cron: '17 4 * * *', scope: 'instance', catchUp: true, isDue: async () => true,
    run: async () => { throw Object.assign(new Error('source failed'), { code: 'SOURCE_FETCH' }); } });
  await s.start(); await s.idle();
  expect(await s.runNow('per-game')).toEqual({ status: 'error', error: { code: 'SOURCE_FETCH', message: 'source failed' } });
});

test('failed job persists the requested game for safe admin diagnostics', async () => {
  s.register({ id: 'game-error', cron: '19 4 * * *', scope: 'instance', catchUp: false, run: async () => { throw Object.assign(new Error('Spiel nicht eingeschaltet oder unbekannt'), { code: 'NOT_FOUND' }); } });
  await s.runNow('game-error', { gameId: 'vanguard' });
  const run = await lastRun(db, 'game-error');
  expect(JSON.parse(run!.message!)).toEqual({ code: 'NOT_FOUND', message: 'Spiel nicht eingeschaltet oder unbekannt', gameId: 'vanguard' });
});
