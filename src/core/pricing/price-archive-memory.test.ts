import { createWriteStream } from 'node:fs';
import { join } from 'node:path';
import { once } from 'node:events';
import { createGzip } from 'node:zlib';
import { expect, test } from 'vitest';
import { scaled } from '../../../tests/helpers/time';
import { useTmpDir } from '../../../tests/helpers/tmp';
import { openPriceFileWrite, priceFileBytes } from '../db/prices/file';
import { dayString } from '../db/prices/day';
import { importPriceArchive, type PriceArchiveMapping } from './archive';
import { beginImport } from './store/import';
const tmp = useTmpDir();

// Größentest Plan Umzug A1: Archiv mit 1 Mio. Tagespunkten (5.000 Reihen × 200 Tage, dazu übersprungene Zeilen einer anderen Quelle),
// gestreamt und gestaged; fester V8-Heap 384 MiB (vitest.memory.config.ts), Prozess-RSS < 1 GiB. Werte synthetisch.
const SERIES = 5_000; const DAYS = 200; const FIRST = 20_400; // 2025-11-07
const MiB = 1024 * 1024;
const mapping: PriceArchiveMapping = { gameId: 'demo-game', source: 'demo-source', mapper: () => row => row.source !== 'guide' ? { skip: 'other-source' } : { externalId: row.itemId, field: 'trend' } };

test('an archive with one million daily points stays under 384 MiB heap and 1 GiB RSS', async () => {
  const dir = join(tmp(), 'prices'); const file = join(tmp(), 'archive.csv.gz');
  const gzip = createGzip({ level: 1 }); const out = gzip.pipe(createWriteStream(file));
  const write = async (text: string) => { if (!gzip.write(text)) await once(gzip, 'drain'); };
  await write('id,item_id,item_type,price,currency,source,price_type,variant,snapshot_date,recorded_at,user_id\n');
  let changes = 0; let id = 0;
  for (let s = 0; s < SERIES; s++) {
    let value = 100 + s; let lines = '';
    for (let d = 0; d < DAYS; d++) {
      if (d === 0 || (s * 7 + d) % 5 === 0) { value += 1; changes++; }
      const day = dayString(FIRST + d);
      lines += `${++id},syn-${s},catalog_card,${(value / 100).toFixed(2)},EUR,guide,fair,normal,${day} 06:00:00+00,${day} 06:00:00.5+00,\n`;
      if (d % 50 === 0) lines += `${++id},syn-${s},catalog_card,1.00,EUR,other,fair,normal,${day} 06:00:00+00,${day} 06:00:00.5+00,\n`;
    }
    await write(lines);
  }
  gzip.end(); await once(out, 'finish');
  const price = openPriceFileWrite(dir, 'demo-game');
  const own = beginImport(price, { source: 'demo-source', scope: [{ externalId: 'syn-0', field: 'trend' }] }); own.add('syn-0', { trend: 9 });
  own.commit({ day: dayString(FIRST + DAYS + 10), now: new Date(`${dayString(FIRST + DAYS + 10)}T06:41:00Z`), dataCreatedAt: null }); price.close();
  const bytesBefore = priceFileBytes(dir, 'demo-game')!;
  let peakHeap = 0; const sample = () => { peakHeap = Math.max(peakHeap, process.memoryUsage().heapUsed); };
  const timer = setInterval(sample, 20); const started = Date.now();
  try {
    const result = await importPriceArchive(dir, { mapping, file, timezone: 'UTC', now: new Date('2026-07-01T10:00:00Z'), onBatch: sample });
    sample();
    expect(result).toMatchObject({ status: 'imported', points: SERIES * DAYS, skipped: { 'other-source': SERIES * 4 }, written: { series: SERIES, changes, periods: SERIES } });
    const maxRSS = process.resourceUsage().maxRSS; const bytesAfter = priceFileBytes(dir, 'demo-game')!;
    process.stdout.write(`${JSON.stringify({ phase: 'price-archive-memory', rows: result.rows, points: result.points, changes, seconds: +((Date.now() - started) / 1000).toFixed(1),
      peakHeapMiB: +(peakHeap / MiB).toFixed(1), maxRSSKiB: maxRSS, priceFileBytes: { before: bytesBefore, after: bytesAfter } })}\n`);
    expect(peakHeap).toBeLessThan(384 * MiB);
    expect(maxRSS).toBeLessThan(1_048_576);
  } finally { clearInterval(timer); }
}, scaled(900_000));
