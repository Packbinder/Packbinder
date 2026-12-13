import { expect, test } from 'vitest';
import { withGuideFile } from '../../../src/core/pricing/guide-file';
import { tcgcsv } from '.';
import { configSchema, syntheticPrices, tcgcsvExternalId } from './price-guide';
import responses from './fixtures/responses.json';
import recording from './fixtures/recording.json';
const recorded = responses as Record<string, unknown>;
type Envelope = { success: boolean; errors: unknown[]; results: Record<string, unknown>[] };
// Antwortet aus der Aufzeichnung; `groups` optional auf die aufgezeichnete Gruppe begrenzt, alles andere 404.
function fake(patch: Record<string, unknown> = {}, onlyRecorded = true) {
  const urls: string[] = [];
  const fetchImpl = (async (url: string) => {
    urls.push(String(url)); const key = String(url);
    let body = key in patch ? patch[key] : recorded[key];
    if (body === undefined) return new Response('missing', { status: 404 });
    if (typeof body === 'string') return new Response(body);
    const group = /\/tcgplayer\/(\d+)\/groups$/.exec(key);
    if (group && onlyRecorded && !(key in patch)) {
      const game = Object.values(recording.recorded).find(g => g.categoryId === Number(group[1]))!;
      body = { ...(body as Envelope), results: (body as Envelope).results.filter(r => r.groupId === game.group) };
    }
    return Response.json(body);
  }) as typeof fetch;
  return { urls, fetchImpl };
}
async function guide(categoryId: number, f: ReturnType<typeof fake>) {
  return withGuideFile(tcgcsv, { signal: new AbortController().signal, version: 'test', fetchImpl: f.fetchImpl, budget: { take() {} } }, async ctx => {
    const version = await tcgcsv.priceGuideVersion!(ctx, { categoryId, subTypes: {} });
    const rows = []; for await (const row of tcgcsv.priceGuide!(ctx, { categoryId, subTypes: {} })) rows.push(row);
    return { version, rows, createdAt: tcgcsv.priceGuideCreatedAt!(ctx.metadata) };
  });
}

test('contract: USD, off by default, rights model a with only mapping keys in packages, 100 ms, one host, 10,000 requests per day', () => {
  expect(tcgcsv).toMatchObject({ id: 'tcgcsv', currency: 'USD', defaultEnabled: false, models: ['a'], packageFields: ['keys'], minIntervalMs: 100, hosts: ['tcgcsv.com'], requestBudget: { perDay: 10000 } });
  expect(Object.keys(tcgcsv.capabilities.prices.fields)).toEqual(['marketPrice']);
  expect(tcgcsv.attribution.de).toBe('Preisdaten: TCGplayer über TCGCSV');
});

test.each(Object.entries(recording.recorded))('recorded %s group: key productId:subTypeName, only marketPrice, two subtypes stay separate', async (_game, g) => {
  const f = fake(); const result = await guide(g.categoryId, f);
  expect(result.version).toBe('2026-10-24T20:05:44.000Z'); expect(result.createdAt).toBe(result.version);
  const prices = (recorded[`https://tcgcsv.com/tcgplayer/${g.categoryId}/${g.group}/prices`] as Envelope).results;
  expect(result.rows).toHaveLength(prices.length);
  expect(new Set(result.rows.map(r => r.externalId)).size).toBe(prices.length);
  for (const [n, row] of result.rows.entries()) {
    expect(row.externalId).toBe(`${prices[n].productId}:${prices[n].subTypeName}`);
    expect(row.fields).toEqual({ marketPrice: prices[n].marketPrice ?? null });
  }
  expect(f.urls).toEqual(['https://tcgcsv.com/last-updated.txt', `https://tcgcsv.com/tcgplayer/${g.categoryId}/groups`, `https://tcgcsv.com/tcgplayer/${g.categoryId}/${g.group}/prices`]);
});

test('every group must load: success=false, schema errors and a missing group abort the whole category', async () => {
  const lorcana = recording.recorded.lorcana; const pricesUrl = `https://tcgcsv.com/tcgplayer/71/${lorcana.group}/prices`;
  const prices = recorded[pricesUrl] as Envelope;
  await expect(guide(71, fake({ [pricesUrl]: { ...prices, success: false } }))).rejects.toMatchObject({ code: 'SOURCE_FETCH' });
  await expect(guide(71, fake({ [pricesUrl]: { ...prices, results: [{ productId: 'x', subTypeName: 'Normal' }] } }))).rejects.toMatchObject({ code: 'SOURCE_FETCH' });
  await expect(guide(71, fake({ 'https://tcgcsv.com/tcgplayer/71/groups': { success: true, errors: [], results: 'nope' } }))).rejects.toMatchObject({ code: 'SOURCE_FETCH' });
  // Alle aufgezeichneten Gruppen: nur eine hat Preise, die übrigen fehlen (404) → kein Teilerfolg.
  await expect(guide(71, fake({}, false))).rejects.toMatchObject({ code: 'SOURCE_FETCH', status: 404 });
});

test('mapping helper: subtype table per game, sealed only Normal, no key without ID or subtype', () => {
  const config = { categoryId: 3, subTypes: { Normal: 'normal', Holofoil: 'holo', 'Reverse Holofoil': 'reverse' } };
  expect(tcgcsvExternalId(config, 'reverse', 610930)).toBe('610930:Reverse Holofoil');
  expect(tcgcsvExternalId(config, 'holo', '610930')).toBe('610930:Holofoil');
  expect(tcgcsvExternalId(config, null, 610930)).toBe('610930:Normal');
  expect(tcgcsvExternalId(config, 'firstEdition', 610930)).toBeNull();
  expect(tcgcsvExternalId(config, 'normal', undefined)).toBeNull();
  expect(tcgcsvExternalId(config, 'normal', '0')).toBeNull();
  expect(tcgcsvExternalId(undefined, 'normal', 1)).toBeNull();
  expect(configSchema.safeParse({ categoryId: 3, subTypes: { Normal: 'normal', Unlimited: 'normal' } }).success).toBe(false);
});

test('recorder replaces every price number and keeps IDs, subtypes and null', () => {
  const out = syntheticPrices({ success: true, errors: [], results: [{ productId: 1, subTypeName: 'Normal', marketPrice: 9999.99, lowPrice: 0.12, midPrice: null }] });
  expect(out.results[0]).toEqual({ productId: 1, subTypeName: 'Normal', marketPrice: 0.37, lowPrice: 1.28, midPrice: null });
  for (const [url, body] of Object.entries(recorded)) if (url.endsWith('/products')) for (const row of (body as Envelope).results) expect(Object.keys(row).sort()).toEqual(['categoryId', 'groupId', 'productId']);
});
