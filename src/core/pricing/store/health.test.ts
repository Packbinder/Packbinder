import { closeSync, existsSync, openSync, readFileSync, writeFileSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { catalogDb } from '../../../../tests/helpers/catalog';
import { useCleanup, useTmpDir } from '../../../../tests/helpers/tmp';
import { clearPendingQuarantine, openPriceFileWrite, priceFilePath, pricesDirFor, quarantinePriceFile, readQuarantineHistory } from '../../db/prices/file';
import { closePriceFiles, priceFiles } from '../../db/prices/files';
import { pricePoint } from '../../db/schema/pricing';
import { beginImport } from './import';
import { deletePriceData, priceHealth } from './health';
import { localFileRelease, openForImport } from './files';
import { withPriceRead } from './read';
import { markGlobalMigrated } from './markers';
const tmp = useTmpDir(); const cleanup = useCleanup();
const GAME = 'demo-game';
async function setup() {
  const db = await catalogDb(tmp(), cleanup); const dir = pricesDirFor(db); cleanup(() => closePriceFiles(dir));
  return { db, dir };
}
function publish(dir: string, day: string, opts: { quarantined?: { at: string; file: string } } = {}) {
  const file = openPriceFileWrite(dir, GAME, opts);
  const job = beginImport(file, { source: 'cardmarket', scope: [{ externalId: '100', field: 'trend' }] }); job.add('100', { trend: 1 });
  job.commit({ day, now: new Date(`${day}T06:41:00Z`), dataCreatedAt: null }); file.close();
}

// Spec Preise §4.6: Health je eingeschaltetem Spiel ok | missing | broken | rebuilding | migrating, dazu pricesDegraded.
test('migrating while the game still reads price_point; missing after the move without a file', async () => {
  const { db } = await setup();
  db.insert(pricePoint).values({ source: 'cardmarket', externalId: '100', field: 'trend', currency: 'EUR', day: '2026-10-20', valueMinor: 100 }).run();
  expect(priceHealth(db)).toEqual({ prices: { [GAME]: 'migrating' }, degraded: false });
  db.delete(pricePoint).run(); markGlobalMigrated(db, new Date());
  expect(priceHealth(db)).toEqual({ prices: { [GAME]: 'missing' }, degraded: true });
});

test('ok with a readable file; broken when the file is unreadable', async () => {
  const { db, dir } = await setup(); markGlobalMigrated(db, new Date());
  publish(dir, '2026-10-20');
  expect(priceHealth(db)).toEqual({ prices: { [GAME]: 'ok' }, degraded: false });
  priceFiles(dir).closeAll(); writeFileSync(priceFilePath(dir, GAME), Buffer.alloc(4096, 3));
  expect(priceHealth(db)).toEqual({ prices: { [GAME]: 'broken' }, degraded: true });
});

test('rebuilding while the worker holds the file and after a quarantine until the first ok import', async () => {
  const { db, dir } = await setup(); markGlobalMigrated(db, new Date());
  publish(dir, '2026-10-20');
  priceFiles(dir).release(GAME);
  expect(priceHealth(db)).toEqual({ prices: { [GAME]: 'rebuilding' }, degraded: true });
  const at = new Date('2026-10-21T05:00:00Z'); const moved = quarantinePriceFile(dir, GAME, at);
  openPriceFileWrite(dir, GAME, { quarantined: { at: at.toISOString(), file: moved } }).close(); clearPendingQuarantine(dir, GAME); priceFiles(dir).reacquire(GAME);
  expect(priceHealth(db)).toEqual({ prices: { [GAME]: 'rebuilding' }, degraded: true });
  publish(dir, '2026-10-21');
  expect(priceHealth(db)).toEqual({ prices: { [GAME]: 'ok' }, degraded: false });
});

test('deleting price data of a game: app connections close, file with WAL and SHM is gone, size is reported', async () => {
  const { db, dir } = await setup(); markGlobalMigrated(db, new Date()); publish(dir, '2026-10-20');
  const reader = priceFiles(dir).read(GAME)!;
  const result = await deletePriceData(dir, GAME, localFileRelease(dir));
  expect(result.bytes).toBeGreaterThan(0);
  expect(reader.open).toBe(false);
  for (const suffix of ['', '-wal', '-shm']) expect(existsSync(priceFilePath(dir, GAME) + suffix)).toBe(false);
  expect(priceHealth(db)).toEqual({ prices: { [GAME]: 'missing' }, degraded: true });
  expect(await deletePriceData(dir, GAME, localFileRelease(dir))).toEqual({ gameId: GAME, bytes: 0 });
  expect(existsSync(join(dir, 'quarantine'))).toBe(false);
});

// Gegenlesen PR #47, Befund 1: Eine beschädigte Seite in price_value bei lesbarem meta bricht die Wertberechnung nicht ab;
// das Spiel gilt als broken, bis der Worker die Datei übernimmt.
test('a damaged value page after opening gives no market price for that game, health says broken', async () => {
  const { db, dir } = await setup(); markGlobalMigrated(db, new Date());
  const file = openPriceFileWrite(dir, GAME); const scope = Array.from({ length: 3000 }, (_, n) => ({ externalId: String(n), field: 'trend' }));
  const job = beginImport(file, { source: 'cardmarket', scope }); for (const s of scope) job.add(s.externalId, { trend: 1 });
  job.commit({ day: '2026-10-20', now: new Date('2026-10-20T06:41:00Z'), dataCreatedAt: null }); file.pragma('wal_checkpoint(TRUNCATE)');
  const root = file.prepare("SELECT rootpage FROM sqlite_master WHERE name = 'price_value'").pluck().get() as number; file.close();
  const path = priceFilePath(dir, GAME); const pageSize = readFileSync(path).readUInt16BE(16);
  const fd = openSync(path, 'r+'); writeSync(fd, Buffer.alloc(64, 0xff), 0, 64, (root - 1) * pageSize); closeSync(fd);
  expect(priceHealth(db)).toEqual({ prices: { [GAME]: 'ok' }, degraded: false });
  const key = { gameId: GAME, source: 'cardmarket', externalId: '7', field: 'trend' };
  const read = () => withPriceRead(db, { day: '2026-10-20', maxAgeDays: 7 }, r => ({ at: r.admitted(key), history: r.history(key) }));
  expect(read()).toEqual({ at: { minor: null, priceDay: null, hints: [] }, history: { periods: [], points: [], suspects: [] } });
  expect(priceHealth(db)).toEqual({ prices: { [GAME]: 'broken' }, degraded: true });
  // Die Übernahme durch den Worker (release/reacquire) hebt die Markierung auf.
  priceFiles(dir).release(GAME); priceFiles(dir).reacquire(GAME);
  expect(priceHealth(db).prices[GAME]).toBe('ok');
});

// Befund 4: Ein Abbruch nach dem Verschieben in die Quarantäne bleibt über den Neustart sichtbar.
test('a quarantine interrupted after the move is pending in health and finished by the next import', async () => {
  const { db, dir } = await setup(); markGlobalMigrated(db, new Date()); publish(dir, '2026-10-20');
  const moved = quarantinePriceFile(dir, GAME, new Date('2026-10-21T05:00:00Z'));
  expect(existsSync(priceFilePath(dir, GAME))).toBe(false);
  expect(priceHealth(db)).toEqual({ prices: { [GAME]: 'rebuilding' }, degraded: true });
  const { db: file, quarantined } = await openForImport(dir, GAME, { files: localFileRelease(dir) });
  expect(quarantined).toEqual({ at: '2026-10-21T05:00:00.000Z', file: moved });
  expect(readQuarantineHistory(file)).toEqual([{ at: '2026-10-21T05:00:00.000Z', file: 'quarantine/demo-game-2026-10-21T05-00-00-000Z.sqlite' }]);
  file.close();
  const again = await openForImport(dir, GAME, { files: localFileRelease(dir) }); cleanup(() => again.db.close());
  expect(again.quarantined).toBeNull(); expect(readQuarantineHistory(again.db)).toHaveLength(1);
});
