import { afterEach, expect, test, vi } from 'vitest';
import { collectionDb } from '../../../tests/helpers/collection';
import { scaled } from '../../../tests/helpers/time';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { CSV_MAX_BYTES, importCsv } from './csv-import';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());

// Gegenlesen #81: Eine angemeldete Person kann die Grenze von 5 MiB ausschöpfen, auch nur als Vorschau. Fester V8-Heap 384 MiB (`test:memory`).
const fill = (head: string, unit: string) => new TextEncoder().encode(head + unit.repeat(Math.floor((CSV_MAX_BYTES - head.length) / unit.length)));

test.each([
  ['short lines', fill('Name;Menge\n', 'a\n'), 'CSV_TOO_MANY_LINES'],
  ['empty lines', fill('Name;Menge\n', '\n'), 'CSV_NO_VALID_ROWS'],
  ['one long header', fill('Name;Menge;', 'a;'), 'CSV_NO_VALID_ROWS'],
  ['one long row', fill('Name;Menge\n', 'a;'), 'CSV_NO_VALID_ROWS'],
  ['one long quoted cell', fill('Name;Menge\n"', 'a'), 'CSV_INVALID'],
])('a file of 5 MiB with %s is refused below the heap limit', async (label, body, code) => {
  const d = await collectionDb(tmp(), cleanup);
  const failure = await importCsv(d.a, body).then(() => null, (e: { body?: { code?: string } }) => e.body?.code);
  expect(failure).toBe(code);
  const heap = process.memoryUsage().heapUsed;
  process.stdout.write(`${JSON.stringify({ phase: 'csv-import', label, heapUsed: heap, maxRSS: process.resourceUsage().maxRSS })}\n`);
  expect(process.resourceUsage().maxRSS).toBeLessThan(1_048_576);
}, scaled(60_000));
