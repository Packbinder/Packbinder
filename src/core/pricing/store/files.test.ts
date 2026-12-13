import { chmodSync, existsSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { useCleanup, useTmpDir } from '../../../../tests/helpers/tmp';
import { openPriceFileWrite, readQuarantineHistory } from '../../db/prices/file';
import { closePriceFiles, priceFiles } from '../../db/prices/files';
import { answerFileRequest, fileRequestOf, localFileRelease, openForImport, workerFileRelease } from './files';
const tmp = useTmpDir(); const cleanup = useCleanup();

test('damaged file: app connections close first, then quarantine and rebuild with a visible record', async () => {
  const dir = join(tmp(), 'prices'); openPriceFileWrite(dir, 'demo-game').close(); cleanup(() => closePriceFiles(dir));
  const appConnection = priceFiles(dir).read('demo-game')!;
  writeFileSync(join(dir, 'demo-game.sqlite'), Buffer.alloc(4096, 3)); writeFileSync(join(dir, 'demo-game.sqlite-wal'), 'synthetic');
  const calls: string[] = []; const local = localFileRelease(dir);
  const files = {
    async release(gameId: string) { calls.push(`release:${gameId}:${existsSync(join(dir, 'demo-game.sqlite'))}`); await local.release(gameId); },
    async reacquire(gameId: string) { calls.push(`reacquire:${gameId}`); await local.reacquire(gameId); },
  };
  const { db, quarantined } = await openForImport(dir, 'demo-game', { files, now: new Date('2026-10-24T06:41:00.000Z') }); cleanup(() => db.close());
  expect(calls).toEqual(['release:demo-game:true', 'reacquire:demo-game']);
  expect(appConnection.open).toBe(false);
  expect(quarantined).toEqual({ at: '2026-10-24T06:41:00.000Z', file: join(dir, 'quarantine', 'demo-game-2026-10-24T06-41-00-000Z.sqlite') });
  // -shm stammt von der lesenden App-Verbindung und wandert mit.
  expect(readdirSync(join(dir, 'quarantine')).sort()).toEqual(['', '-shm', '-wal'].map(s => `demo-game-2026-10-24T06-41-00-000Z.sqlite${s}`).sort());
  expect(readQuarantineHistory(db)).toEqual([{ at: '2026-10-24T06:41:00.000Z', file: 'quarantine/demo-game-2026-10-24T06-41-00-000Z.sqlite' }]);
  expect(priceFiles(dir).read('demo-game')?.open).toBe(true);
});

test('missing rights are reported, never quarantined', async () => {
  const dir = join(tmp(), 'prices'); openPriceFileWrite(dir, 'demo-game').close();
  chmodSync(join(dir, 'demo-game.sqlite'), 0o000); cleanup(() => chmodSync(join(dir, 'demo-game.sqlite'), 0o600));
  const calls: string[] = [];
  await expect(openForImport(dir, 'demo-game', { files: { async release() { calls.push('release'); }, async reacquire() { calls.push('reacquire'); } } })).rejects.toThrow();
  expect(calls).toEqual([]); expect(existsSync(join(dir, 'quarantine'))).toBe(false);
});

test('a healthy or missing file opens without touching app connections', async () => {
  const dir = join(tmp(), 'prices'); const calls: string[] = [];
  const files = { async release() { calls.push('release'); }, async reacquire() { calls.push('reacquire'); } };
  const first = await openForImport(dir, 'demo-game', { files }); first.db.close();
  const second = await openForImport(dir, 'demo-game', { files }); second.db.close();
  expect([first.quarantined, second.quarantined, calls]).toEqual([null, null, []]);
});

test('worker signal: request over the port, the parent closes its connections and answers; no answer is an error, not a quarantine', async () => {
  const { EventEmitter } = await import('node:events');
  const dir = join(tmp(), 'prices'); openPriceFileWrite(dir, 'demo-game').close(); cleanup(() => closePriceFiles(dir));
  const appConnection = priceFiles(dir).read('demo-game')!;
  const toParent = new EventEmitter(); const toWorker = new EventEmitter();
  // Elternseite: beantwortet Anfragen mit dem Dateiverwalter dieses Threads.
  toParent.on('message', (message: unknown) => { const request = fileRequestOf(message); if (request) { answerFileRequest(dir, request); toWorker.emit('message', { filesAck: request.id }); } });
  const port = { postMessage: (m: unknown) => toParent.emit('message', m), on: toWorker.on.bind(toWorker), off: toWorker.off.bind(toWorker) };
  const files = workerFileRelease(port, { timeoutMs: 1000 });
  await files.release('demo-game'); expect(appConnection.open).toBe(false); expect(priceFiles(dir).read('demo-game')).toBeNull();
  await files.reacquire('demo-game'); expect(priceFiles(dir).read('demo-game')?.open).toBe(true);
  const silent = workerFileRelease({ postMessage() {}, on() {}, off() {} }, { timeoutMs: 20 });
  await expect(silent.release('demo-game')).rejects.toMatchObject({ code: 'PRICES_RELEASE_TIMEOUT' });
});

// Gegenlesen PR #47, Befund 3: Gültige Version und integrity_check, aber eine Pflichtspalte fehlt → beschädigt, Quarantäne.
test('a missing required column is damage: quarantine and rebuild instead of failing every import', async () => {
  const dir = join(tmp(), 'prices'); const db = openPriceFileWrite(dir, 'demo-game');
  db.exec('ALTER TABLE price_value RENAME COLUMN value_minor TO renamed'); db.close();
  const { db: file, quarantined } = await openForImport(dir, 'demo-game', { now: new Date('2026-10-24T06:41:00.000Z') }); cleanup(() => file.close());
  expect(quarantined?.at).toBe('2026-10-24T06:41:00.000Z');
  expect((file.pragma('table_info(price_value)') as { name: string }[]).map(c => c.name)).toEqual(['series_id', 'day', 'value_minor']);
});
