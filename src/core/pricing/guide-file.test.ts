import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { useTmpDir } from '../../../tests/helpers/tmp';
import { readJsonArray, withGuideFile } from './guide-file';
import { cardmarket } from '../../../modules/sources/cardmarket';
import { syntheticGuide } from '../../../modules/sources/cardmarket/price-guide';
const tmp = useTmpDir();
test('streams nested and escaped values across chunks and reads metadata before and after array', async () => {
  const file = join(tmp(), 'guide.json');
  await writeFile(file, '{"version":1,"priceGuides":[{"idProduct":1,"text":"x\\\"}]{","nested":[1,2]},{"idProduct":2}],"createdAt":"2026-10-22T00:00:00Z"}');
  const metadata: Record<string, unknown> = {}; const rows = [];
  for await (const row of readJsonArray(file, 'priceGuides', metadata, 7)) rows.push(row);
  expect(rows).toEqual([{ idProduct: 1, text: 'x"}]{', nested: [1, 2] }, { idProduct: 2 }]);
  expect(metadata).toEqual({ version: 1, createdAt: '2026-10-22T00:00:00Z' });
});
test('truncated guide rejects instead of committing a partial success', async () => {
  const file = join(tmp(), 'bad.json'); await writeFile(file, '{"priceGuides":[{"idProduct":1},');
  await expect(async () => { for await (const row of readJsonArray(file, 'priceGuides', {})) void row; }).rejects.toThrow();
});
test('Cardmarket guide uses separate download mode, parses field names, and recorder synthesizes every price', async () => {
  const real = { version: 1, createdAt: '2026-10-22T00:00:00Z', priceGuides: [{ idProduct: 123, idCategory: 1, trend: 98765.43, 'trend-foil': 12345.67, 'trend-holo': 43210.12, avg30: null }] };
  const safe = syntheticGuide(real);
  expect(safe.priceGuides[0]).toEqual({ idProduct: 123, idCategory: 1, trend: 1.23, 'trend-foil': 2.34, 'trend-holo': 3.45, avg30: null });
  let called = 0;
  const result = await withGuideFile(cardmarket, { signal: new AbortController().signal, version: 'test', fetchImpl: async (url, init) => {
    called++; expect(String(url)).toBe('https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_6.json'); expect(init?.redirect).toBe('manual'); return Response.json(safe);
  } }, async ctx => { const rows = []; for await (const row of cardmarket.priceGuide!(ctx, { idGame: 6 })) rows.push(row); return { rows, createdAt: cardmarket.priceGuideCreatedAt!(ctx.metadata) }; });
  expect(called).toBe(1); expect(result).toEqual({ rows: [{ externalId: '123', fields: { trend: 1.23, 'trend-foil': 2.34, 'trend-holo': 3.45, avg7: null, 'avg7-foil': null, avg30: null, 'avg30-foil': null } }], createdAt: '2026-10-22T00:00:00Z' });
});
