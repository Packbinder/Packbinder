import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { readList, SCALE_OUTLIERS, syntheticList } from '../../../../tests/helpers/price-data';
import { scaled } from '../../../../tests/helpers/time';
import { useTmpDir } from '../../../../tests/helpers/tmp';
import { openPriceFileWrite } from '../../db/prices/file';
import { beginImport } from './import';
const tmp = useTmpDir();

// Speichertest Plan Preise T1.7: voller Import aller fünf Listen (Größen aus Spec Preise §3) in reale Preisdateien, je
// Liste ein Anfangstag und ein Tag mit Änderungen. Fester V8-Heap 384 MiB (vitest.memory.config.ts), Prozess-RSS < 1 GiB.
const LISTS = [
  { gameId: 'list-a', products: 128_876, series: 562_399 }, { gameId: 'list-b', products: 80_029, series: 196_136 },
  { gameId: 'list-c', products: 13_450, series: 37_429 }, { gameId: 'list-d', products: 3_983, series: 20_619 },
  { gameId: 'list-e', products: 1_862, series: 9_200 },
];
const MiB = 1024 * 1024;

test('full import of all five lists into real price files stays under 384 MiB heap and 1 GiB RSS', async () => {
  const dir = join(tmp(), 'prices'); const lists = join(tmp(), 'lists'); mkdirSync(lists);
  let peakHeap = 0; const sample = () => { peakHeap = Math.max(peakHeap, process.memoryUsage().heapUsed); };
  const results: Record<string, { stored: number; changed: number }> = {};
  for (const [n, spec] of LISTS.entries()) {
    const list = syntheticList({ ...spec, valueSeries: Math.round(spec.series * 200 / 560), seed: 7_000 + n });
    const file = openPriceFileWrite(dir, spec.gameId);
    try {
      for (const [day, date] of [[1, '2026-10-23'], [2, '2026-10-24']] as const) {
        const path = join(lists, `${spec.gameId}-${day}.ndjson`); await list.writeDay(path, day); sample();
        const job = beginImport(file, { source: 'cardmarket', scope: list.scope(), outliers: SCALE_OUTLIERS }); sample();
        let rows = 0;
        for await (const row of readList(path)) { job.add(row.id, row.f); if (++rows % 10_000 === 0) sample(); }
        results[`${spec.gameId}/${day}`] = job.commit({ day: date, now: new Date(`${date}T06:41:00Z`), dataCreatedAt: null }); sample();
      }
    } finally { file.close(); }
    expect(results[`${spec.gameId}/1`].stored).toBe(spec.series);
  }
  const maxRSS = process.resourceUsage().maxRSS;
  process.stdout.write(`${JSON.stringify({ phase: 'price-file-memory', lists: LISTS.length, series: LISTS.reduce((s, l) => s + l.series, 0), peakHeapMiB: +(peakHeap / MiB).toFixed(1), maxRSSKiB: maxRSS, results })}\n`);
  expect(peakHeap).toBeLessThan(384 * MiB);
  expect(maxRSS).toBeLessThan(1_048_576);
}, scaled(900_000));
