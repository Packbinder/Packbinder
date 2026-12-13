import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { collectionDb } from '../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { acquireInstanceLock } from '../db/lock';
import { catalogGame } from '../db/schema/catalog';
import { importPending, orderImportKey } from '../db/schema/collection';
import { runPendingImportCli } from './pending-import-cli';

// Befehl `import:pending` (Spec Bestellungen §1.2, Plan P1) gegen einen Test-Datenordner; Shop, Bestellung und Namen sind erfunden.
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());
const line = (n: number, over: Record<string, unknown> = {}) => ({ key: `synthetic-order-${n}`, kind: 'card', gameId: 'demo-game', name: 'Erfundene Karte', setName: 'Erfundenes Set',
  number: '7', language: 'de', variant: null, condition: null, quantity: 1, purchaseMinor: 199, purchaseCurrency: 'EUR', purchaseDate: '2026-03-10', shop: 'Erfundener Shop',
  orderNumber: 'A-1001', position: n, sourceKey: n === 1 ? { source: 'cardmarket', externalId: '100' } : null, note: 'Versand anteilig nicht enthalten', ...over });
async function setup(lines: unknown[] = [line(1), line(2)]) {
  const dir = tmp(); const d = await collectionDb(dir, cleanup);
  const file = join(dir, 'bestellungen.json'); writeFileSync(file, JSON.stringify({ format: 'packbinder-pending-orders', version: 1, lines }));
  const run = (...args: string[]) => runPendingImportCli(['--to', 'c@example.test', '--file', file, ...args], { DATA_DIR: dir, PACKBINDER_TEST_MODULES: '1' });
  const rows = () => [d.db.select().from(importPending).where(eq(importPending.userId, 'c')).all().length, d.db.select().from(orderImportKey).all().length];
  return { ...d, dir, file, run, rows };
}
const SECRET = ['Erfundene Karte', 'Erfundenes Set', 'Erfundener Shop', 'A-1001', 'c@example.test', 'synthetic-order', 'Versand'];

test('dry run and run report only counts; a second run skips every key', async () => {
  const { run, rows } = await setup();
  const dry = await run('--dry-run');
  expect(dry).toEqual({ code: 0, output: { status: 'dry-run', counts: { new: 2, likelyDuplicate: 0, skippedKey: 0, matchedByKey: 1 } } });
  expect(rows()).toEqual([0, 0]);
  const done = await run();
  expect(done).toEqual({ code: 0, output: { status: 'imported', counts: { new: 2, likelyDuplicate: 0, skippedKey: 0, matchedByKey: 1 } } });
  for (const text of SECRET) expect(JSON.stringify([dry, done])).not.toContain(text);
  expect(rows()).toEqual([2, 2]);
  expect(await run()).toEqual({ code: 0, output: { status: 'imported', counts: { new: 0, likelyDuplicate: 0, skippedKey: 2, matchedByKey: 0 } } });
  expect(rows()).toEqual([2, 2]);
});

test('a running app (instance lock held) aborts with exit 2 without writing', async () => {
  const { dir, run, rows } = await setup();
  const lock = await acquireInstanceLock(dir); cleanup(() => lock.release());
  expect(await run()).toEqual({ code: 2, output: { status: 'app-running' } });
  expect(rows()).toEqual([0, 0]);
});

test('usage, unknown account, missing or invalid file and a disabled game abort with exit 1 and name only line and field', async () => {
  const { db, dir, file, run, rows } = await setup([line(1), line(2, { quantity: 0, name: 'Geheimer Name' })]);
  const env = { DATA_DIR: dir, PACKBINDER_TEST_MODULES: '1' };
  expect(await runPendingImportCli(['--file', file], env)).toMatchObject({ code: 1, output: { status: 'usage' } });
  expect(await runPendingImportCli(['--to', 'c@example.test', '--file', file, '--replace'], env)).toMatchObject({ code: 1, output: { status: 'usage' } });
  expect(await runPendingImportCli(['--to', 'c@example.test', '--file', join(dir, 'fehlt.json')], env)).toEqual({ code: 1, output: { status: 'no-file' } });
  const invalid = await run();
  expect(invalid).toEqual({ code: 1, output: { status: 'invalid-file', error: 'INVALID_FILE', line: 2, field: 'quantity' } });
  expect(JSON.stringify(invalid)).not.toContain('Geheimer Name');
  writeFileSync(file, '{ kein json');
  expect(await run()).toEqual({ code: 1, output: { status: 'invalid-file', error: 'INVALID_JSON', line: null, field: null } });
  writeFileSync(file, JSON.stringify({ format: 'packbinder-pending-orders', version: 1, lines: [line(1)] }));
  expect(await runPendingImportCli(['--to', 'niemand@example.test', '--file', file], env)).toEqual({ code: 1, output: { status: 'unknown-account' } });
  db.update(catalogGame).set({ enabled: false }).where(eq(catalogGame.id, 'demo-game')).run();
  expect(await run()).toEqual({ code: 1, output: { status: 'invalid-file', error: 'UNKNOWN_GAME', line: 1, field: 'gameId' } });
  expect(await runPendingImportCli(['--to', 'c@example.test', '--file', file], { DATA_DIR: tmp(), PACKBINDER_TEST_MODULES: '1' })).toEqual({ code: 1, output: { status: 'no-database' } });
  expect(rows()).toEqual([0, 0]);
});
