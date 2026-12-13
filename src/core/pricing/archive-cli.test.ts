import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, expect, test, vi } from 'vitest';
import { catalogDb } from '../../../tests/helpers/catalog';
import { demoPriceArchives } from '../../../tests/helpers/demo-price-archives';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { acquireInstanceLock } from '../db/lock';
import { openPriceFileRead, pricesDirFor } from '../db/prices/file';
import { priceArchiveMappings } from '../modules/price-archives';
import { runPriceArchiveCli } from './archive-cli';
import { markGlobalMigrated } from './store/markers';

// Befehl `import:price-archive` (Plan A1) gegen einen Test-Datenordner; Archiv und IDs sind erfunden.
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());
async function setup() {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  const dir = tmp(); const db = await catalogDb(dir, cleanup);
  const file = join(dir, 'archiv.csv.gz');
  writeFileSync(file, gzipSync(['item_id,item_type,price,currency,source,price_type,variant,snapshot_date,recorded_at',
    'zz-1,catalog_card,1.5,EUR,guide,fair,normal,2026-07-01 06:00:00+00,2026-07-01 06:00:01+00',
    'zz-1,catalog_card,1.75,EUR,guide,fair,normal,2026-07-02 06:00:00+00,2026-07-02 06:00:01+00',
    'zz-2,catalog_card,9,EUR,other,fair,normal,2026-07-02 06:00:00+00,2026-07-02 06:00:01+00'].join('\n') + '\n'));
  const env = { DATA_DIR: dir, PACKBINDER_TEST_MODULES: '1', TZ: 'Europe/Berlin' };
  const run = (...args: string[]) => runPriceArchiveCli(['--game', 'demo-game', '--source', 'demo-source', '--file', file, ...args], env);
  return { dir, db, file, env, run };
}
const archived = (dir: string) => { const db = openPriceFileRead(join(dir, 'prices'), 'demo-game'); try { return db ? db.prepare('SELECT count(*) FROM price_value').pluck().get() : null; } finally { db?.close(); } };

test('the demo archive mapping is registered only for tests', () => {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  expect(priceArchiveMappings()).toEqual(expect.arrayContaining([...demoPriceArchives]));
});

test('imports under the instance lock, reports only counts, refuses a running app and a game without migrated prices', async () => {
  const { db, dir, run } = await setup();
  expect(await run()).toEqual({ code: 1, output: { status: 'prices-not-migrated' } });
  markGlobalMigrated(db, new Date());
  const lock = await acquireInstanceLock(dir);
  expect(await run()).toEqual({ code: 2, output: { status: 'app-running' } });
  await lock.release();
  const dry = await run('--dry-run');
  expect(dry).toMatchObject({ code: 0, output: { status: 'dry-run', rows: 3, points: 2, skipped: { 'other-source': 1 }, written: { series: 1, changes: 2, periods: 1 } } });
  expect(archived(dir)).toBeNull();
  const done = await run();
  expect(done).toMatchObject({ code: 0, output: { ...dry.output, status: 'imported' } });
  expect(JSON.stringify(done.output)).not.toMatch(/zz-|1\.5|175/);
  expect(archived(dir)).toBe(2);
  expect(await run()).toMatchObject({ code: 0, output: { status: 'already-imported' } });
  expect(archived(dir)).toBe(2);
  expect(pricesDirFor(db)).toBe(join(dir, 'prices'));
});

test('usage, unknown mapping, missing database and a broken archive end with exit 1 and a code', async () => {
  const { db, dir, env, file } = await setup(); markGlobalMigrated(db, new Date());
  expect((await runPriceArchiveCli(['--game', 'demo-game'], env)).output.status).toBe('usage');
  expect(await runPriceArchiveCli(['--game', 'demo-game', '--source', 'demo-alt', '--file', file], env)).toEqual({ code: 1, output: { status: 'no-mapping' } });
  expect((await runPriceArchiveCli(['--game', 'demo-game', '--source', 'demo-source', '--file', file], { ...env, DATA_DIR: join(dir, 'leer') })).output.status).toBe('no-database');
  const bad = join(dir, 'kaputt.csv.gz'); writeFileSync(bad, gzipSync('item_id,price\nzz-1,1\n'));
  expect(await runPriceArchiveCli(['--game', 'demo-game', '--source', 'demo-source', '--file', bad], env)).toEqual({ code: 1, output: { status: 'error', error: 'ARCHIVE_HEADER' } });
});
test('follow-up CLI dry run adds a new series on archived days without changing existing run rows', async () => {
  const {db,dir,file,run} = await setup(); markGlobalMigrated(db,new Date());
  expect((await run()).code).toBe(0);
  const before = openPriceFileRead(join(dir,'prices'),'demo-game')!;
  const runs = before.prepare('SELECT * FROM import_run ORDER BY day').all(); before.close();
  writeFileSync(file,gzipSync('item_id,item_type,price,currency,source,price_type,variant,snapshot_date,recorded_at\nnew-box,catalog,12,EUR,guide,fair,,2026-07-01T12:00:00Z,2026-07-01T12:00:00Z\nzz-1,catalog_card,99,EUR,guide,fair,normal,2026-07-01T12:00:00Z,2026-07-01T12:00:00Z\n'));
  expect(await run('--dry-run')).toMatchObject({code:0,output:{status:'dry-run',points:1,skipped:{'already-archived':1}}});
  expect(await run()).toMatchObject({code:0,output:{status:'imported',written:{series:1,changes:1}}});
  const after = openPriceFileRead(join(dir,'prices'),'demo-game')!;
  try { expect(after.prepare('SELECT * FROM import_run ORDER BY day').all()).toEqual(runs); } finally {after.close();}
});

 test('gap CLI selects the gap importer and reports its state prerequisite', async () => {
  const {db,run} = await setup(); markGlobalMigrated(db,new Date());
  expect(await run('--gap')).toEqual({code:1,output:{status:'error',error:'ARCHIVE_GAP_STATE'}});
});
