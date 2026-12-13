import { expect, test } from 'vitest';
import { magic } from '../../../modules/games/magic/loader';
import { useTmpDir } from '../../../tests/helpers/tmp';
import { createSourceFetcher } from './fetch';
import { gameSources } from '../modules/sources';
import { scaled } from '../../../tests/helpers/time';
const tmp = useTmpDir();

test('five large synthetic Magic set files release preceding data below 1 GiB', async () => {
  let now = 0; let fetchedPeak = 0; let parsedPeak = 0;
  const fetcher = createSourceFetcher({ sources: gameSources(magic.manifest), cacheDir: tmp(), version: 'test', signal: new AbortController().signal, now: () => now, sleep: async ms => { now += ms; }, fetchImpl: async input => {
    if (String(input).endsWith('/SetList.json')) return Response.json({ data: Array.from({ length: 5 }, (_, n) => ({ code: `LARGE${n}`, name: `Synthetic large set ${n}`, type: 'expansion', totalSetSize: 5657 })) });
    const code = /\/(LARGE\d)\.json$/.exec(String(input))?.[1]; if (!code) throw new Error('Unexpected source URL');
    return Response.json({ data: { cards: Array.from({ length: 5657 }, (_, n) => ({ uuid: `${code}-${n}`, number: String(n), name: `Synthetic card ${n}`, finishes: ['nonfoil', 'foil'], identifiers: {}, foreignData: [{ language: 'German', name: `Synthetic Karte ${n}` }], text: 'Synthetic unused source text '.repeat(200), legalities: { standard: 'Legal' } })), sealedProduct: [] } });
  } });
  let cards = 0; let sets = 0;
  for await (const record of magic.load({ ...fetcher, async fetchJson(...args) { const data = await fetcher.fetchJson(...args); fetchedPeak = Math.max(fetchedPeak, process.memoryUsage().heapUsed); return data; }, signal: new AbortController().signal, known: { setState: async () => null, setsToRefresh: async () => [] }, log() {} })) {
    if (record.type === 'card') cards++;
    if (record.type === 'set') { sets++; parsedPeak = Math.max(parsedPeak, process.memoryUsage().heapUsed); }
  }
  expect(sets).toBe(5); expect(cards).toBe(28_285);
  process.stdout.write(JSON.stringify({ phase: 'five-large-sets', fetchedHeapPeak: fetchedPeak, parsedHeapPeak: parsedPeak, ...process.memoryUsage(), maxRSS: process.resourceUsage().maxRSS }) + '\n');
  expect(process.resourceUsage().maxRSS).toBeLessThan(1_048_576);
}, scaled(120_000));
