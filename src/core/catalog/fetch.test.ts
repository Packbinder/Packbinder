import { expect, test, vi } from 'vitest';
import { readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { createSourceFetcher } from './fetch';
import { demoSources } from '../../../tests/helpers/demo-sources';
import { useTmpDir } from '../../../tests/helpers/tmp';
const tmp = useTmpDir(); const source = demoSources[0]; const url = 'https://example.test/catalog';
function setup(responses: (Response | Error)[], extra: Partial<Parameters<typeof createSourceFetcher>[0]> = {}) {
  const calls: { url: string; init: RequestInit }[] = []; const waits: number[] = []; let now = 100;
  const dir = tmp();
  const fetcher = createSourceFetcher({ sources: [source], cacheDir: dir, version: '0.1.0', signal: new AbortController().signal,
    fetchImpl: (async (url, init) => { calls.push({ url: String(url), init: init! }); const response = responses.shift()!; if (response instanceof Error) throw response; return response; }) as typeof fetch,
    now: () => now, sleep: async ms => { waits.push(ms); now += ms; }, ...extra });
  return { ...fetcher, calls, waits, dir };
}
test('fetch enforces source hosts and HTTPS and sends attribution headers', async () => {
  const f = setup([Response.json({ ok: 1 })]);
  await expect(f.fetchJson(source.id, 'http://example.test/a')).rejects.toMatchObject({ code: 'SOURCE_NOT_ALLOWED' });
  await expect(f.fetchJson(source.id, 'https://foreign.test/a')).rejects.toMatchObject({ code: 'SOURCE_NOT_ALLOWED' });
  expect(await f.fetchJson(source.id, url)).toEqual({ ok: 1 });
  expect(new Headers(f.calls[0].init.headers).get('user-agent')).toBe('Packbinder/0.1.0 (+https://github.com/frankfurth/packbinder)');
  expect(new Headers(f.calls[0].init.headers).get('accept')).toBe('application/json');
});
test('source interval, ETag, last-modified and 304 use sanitized cache', async () => {
  const f = setup([Response.json({ name: 'Card', image: 'forbidden', nested: { pricing: { value: 1 } } }, { headers: { etag: 'v1', 'last-modified': 'yesterday' } }), new Response(null, { status: 304 })]);
  expect(await f.fetchJson(source.id, url)).toEqual({ name: 'Card', nested: {} });
  expect(await f.fetchJson(source.id, url)).toEqual({ name: 'Card', nested: {} });
  expect(f.waits).toEqual([50]);
  expect(new Headers(f.calls[1].init.headers).get('if-none-match')).toBe('v1');
  const files = await readdir(join(f.dir, source.id));
  expect(await readFile(join(f.dir, source.id, files[0]), 'utf8')).not.toMatch(/forbidden|pricing/);
});
test('503, 503, 200 loads after increasing retry delays', async () => {
  const f = setup([new Response(null, { status: 503 }), new Response(null, { status: 503 }), Response.json({ ok: 1 })]);
  expect(await f.fetchJson(source.id, url)).toEqual({ ok: 1 });
  expect(f.calls).toHaveLength(3); expect(f.waits).toEqual([2000, 10_000]);
});
test('five 503 responses exhaust four retries and report source, URL and status', async () => {
  const f = setup(Array.from({ length: 5 }, () => new Response(null, { status: 503 })));
  await expect(f.fetchJson(source.id, url)).rejects.toMatchObject({ code: 'SOURCE_FETCH', sourceId: source.id, url, status: 503 });
  expect(f.calls).toHaveLength(5); expect(f.waits).toEqual([2000, 10_000, 30_000, 90_000]);
});
test('network failures use the same four retries and preserve the final error', async () => {
  const recovered = setup([new TypeError('connection reset'), new TypeError('connection reset'), Response.json({ ok: 1 })]);
  expect(await recovered.fetchJson(source.id, url)).toEqual({ ok: 1 });
  expect(recovered.waits).toEqual([2000, 10_000]);
  const failed = setup(Array.from({ length: 5 }, () => new TypeError('connection reset')));
  await expect(failed.fetchJson(source.id, url)).rejects.toMatchObject({ code: 'SOURCE_FETCH', status: null, message: expect.stringContaining('connection reset') });
  expect(failed.calls).toHaveLength(5); expect(failed.waits).toEqual([2000, 10_000, 30_000, 90_000]);
});
test('a network error while reading the body retries the request', async () => {
  const body = new ReadableStream({ start(controller) { controller.error(new TypeError('connection reset')); } });
  const f = setup([new Response(body), Response.json({ ok: 1 })]);
  expect(await f.fetchJson(source.id, url)).toEqual({ ok: 1 });
  expect(f.waits).toEqual([2000]); expect(f.calls).toHaveLength(2);
});
test.each([
  [429, '7', 7000],
  [503, '7', 7000],
  [429, 'Thu, 01 Jan 1970 00:00:07 GMT', 6900],
  [503, '999', 300_000],
  [503, 'Thu, 01 Jan 1970 01:00:00 GMT', 300_000],
  [429, 'invalid', 2000],
  [503, '-1', 2000],
  [429, '0', 50],
  [503, 'Thu, 01 Jan 1970 00:00:00 GMT', 50],
])('%i with Retry-After %s waits %i ms including source spacing', async (status, retryAfter, delay) => {
  const f = setup([new Response(null, { status, headers: { 'retry-after': retryAfter } }), Response.json({ ok: 1 })]);
  expect(await f.fetchJson(source.id, url)).toEqual({ ok: 1 });
  expect(f.waits.filter(ms => ms > 0)).toEqual([delay]); expect(f.calls).toHaveLength(2);
});
test('429 without Retry-After exhausts four retries', async () => {
  const f = setup(Array.from({ length: 5 }, () => new Response(null, { status: 429 })));
  await expect(f.fetchJson(source.id, url)).rejects.toMatchObject({ status: 429 });
  expect(f.calls).toHaveLength(5); expect(f.waits).toEqual([2000, 10_000, 30_000, 90_000]);
});
test('configured retry delays still respect the minimum interval between all requests', async () => {
  const f = setup([new Response(null, { status: 503 }), new Response(null, { status: 503 }), Response.json({ ok: 1 })], { retryDelaysMs: [10, 100] });
  expect(await f.fetchJson(source.id, url)).toEqual({ ok: 1 });
  expect(f.waits).toEqual([10, 40, 100]); expect(f.calls).toHaveLength(3);
});
test.each([400, 401, 404, 408])('%i never retries', async status => {
  const f = setup([new Response(null, { status })]);
  await expect(f.fetchJson(source.id, url)).rejects.toMatchObject({ status });
  expect(f.calls).toHaveLength(1); expect(f.waits).toEqual([]);
});
test('an optional 404 returns null without retry', async () => {
  const f = setup([new Response(null, { status: 404 })]);
  expect(await f.fetchJson(source.id, url, { optional404: true })).toBeNull();
  expect(f.calls).toHaveLength(1);
});
test.each([false, true])('abort interrupts retry waiting and never sends another request (Retry-After: %s)', async retryAfter => {
  const controller = new AbortController();
  const f = setup([new Response(null, { status: 503, headers: retryAfter ? { 'retry-after': '300' } : {} }), Response.json({ ok: 1 })],
    { signal: controller.signal, sleep: undefined });
  const pending = f.fetchJson(source.id, url);
  const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  await vi.waitFor(() => expect(f.calls).toHaveLength(1));
  controller.abort(); await rejected;
  expect(f.calls).toHaveLength(1);
});
test('retries stay on the redirect target and do not reset the redirect limit', async () => {
  const redirect = (location: string) => new Response(null, { status: 302, headers: { location } });
  const f = setup([redirect('/target'), new Response(null, { status: 503 }), new Response(null, { status: 503 }), Response.json({ ok: 1 })]);
  expect(await f.fetchJson(source.id, url)).toEqual({ ok: 1 });
  expect(f.calls.map(c => c.url)).toEqual([url, 'https://example.test/target', 'https://example.test/target', 'https://example.test/target']);
  expect(f.waits).toEqual([50, 2000, 10_000]);
  const limited = setup([redirect('/hop1'), new Response(null, { status: 503 }), redirect('/hop2'), redirect('/hop3'), redirect('/hop4')]);
  await expect(limited.fetchJson(source.id, url)).rejects.toMatchObject({ status: 302, url: 'https://example.test/hop3', message: expect.stringMatching(/3.*Weiterleitungen/) });
  expect(limited.calls.map(c => c.url)).toEqual([url, 'https://example.test/hop1', 'https://example.test/hop1', 'https://example.test/hop2', 'https://example.test/hop3']);
});
test('malformed JSON and oversized response fail without retry', async () => {
  const bad = setup([new Response('<html>oops</html>')]);
  await expect(bad.fetchJson(source.id, url)).rejects.toThrow(/kein JSON/);
  const big = setup([new Response('x', { headers: { 'content-length': String(513 * 1024 * 1024) } })]);
  await expect(big.fetchJson(source.id, url)).rejects.toThrow(/512/);
});
test.each([301, 302, 307, 308])('redirect %i follows a relative URL with source spacing and caches under the original URL', async status => {
  const f = setup([
    new Response(null, { status, headers: { location: '/catalog_' } }),
    Response.json({ ok: 1 }, { headers: { etag: 'v1' } }),
    new Response(null, { status, headers: { location: '/catalog_' } }),
    new Response(null, { status: 304 }),
  ]);
  expect(await f.fetchJson(source.id, url)).toEqual({ ok: 1 });
  expect(await f.fetchJson(source.id, url)).toEqual({ ok: 1 });
  expect(f.calls.map(c => c.url)).toEqual([url, 'https://example.test/catalog_', url, 'https://example.test/catalog_']);
  expect(f.calls.every(c => c.init.redirect === 'manual')).toBe(true);
  expect(f.waits).toEqual([50, 50, 50]);
  expect(new Headers(f.calls[3].init.headers).get('if-none-match')).toBe('v1');
  expect(await readdir(join(f.dir, source.id))).toEqual([`${createHash('sha256').update(url).digest('hex')}.json`]);
});
test('redirect may use another host of the same source', async () => {
  const f = setup([new Response(null, { status: 301, headers: { location: 'https://mirror.test/catalog' } }), Response.json({ ok: 1 })],
    { sources: [{ ...source, hosts: ['example.test', 'mirror.test'] }] });
  expect(await f.fetchJson(source.id, url)).toEqual({ ok: 1 });
  expect(f.calls.map(c => c.url)).toEqual([url, 'https://mirror.test/catalog']);
});
test.each(['https://foreign.test/a', 'http://example.test/a', 'https://example.test:444/a', 'https://user:pass@example.test/a'])('redirect rejects disallowed target %s before fetching it', async location => {
  const f = setup([new Response(null, { status: 302, headers: { location } })],
    { sources: [source, { ...demoSources[1], hosts: ['foreign.test'] }] });
  await expect(f.fetchJson(source.id, url)).rejects.toMatchObject({ code: 'SOURCE_NOT_ALLOWED', message: expect.stringContaining(location) });
  expect(f.calls).toHaveLength(1);
});
test('redirect without Location fails clearly', async () => {
  const f = setup([new Response(null, { status: 301 })]);
  await expect(f.fetchJson(source.id, url)).rejects.toThrow(/Location/);
  expect(f.calls).toHaveLength(1);
});
test.each([
  ['404', () => new Response(null, { status: 404 }), 404, ''],
  ['invalid JSON', () => new Response('not-json'), 200, 'kein JSON'],
  ['oversized', () => new Response('x', { headers: { 'content-length': String(513 * 1024 * 1024) } }), 200, '> 512 MB'],
] as const)('failure after redirect reports the final URL and the original URL (%s)', async (_label, response, status, reason) => {
  const f = setup([new Response(null, { status: 301, headers: { location: '/catalog_' } }), response()]);
  const pending = f.fetchJson(source.id, url);
  await expect(pending).rejects.toMatchObject({
    code: 'SOURCE_FETCH', url: 'https://example.test/catalog_', status,
    message: expect.stringContaining(`https://example.test/catalog_: ${status} ${reason}`.trim()),
  });
  await expect(pending).rejects.toThrow(`(nach Weiterleitung von ${url})`);
});
test('three redirects succeed, a fourth fails without fetching its target', async () => {
  const chain = () => [1, 2, 3].map(n => new Response(null, { status: 301, headers: { location: `/hop${n}` } }));
  const f = setup([...chain(), Response.json({ ok: 1 })]);
  expect(await f.fetchJson(source.id, url)).toEqual({ ok: 1 });
  expect(f.waits).toEqual([50, 50, 50]);
  const tooMany = setup([...chain(), new Response(null, { status: 308, headers: { location: '/hop4' } })]);
  await expect(tooMany.fetchJson(source.id, url)).rejects.toMatchObject({ code: 'SOURCE_FETCH', status: 308, message: expect.stringMatching(/3.*Weiterleitungen/) });
  expect(tooMany.calls.map(c => c.url)).toEqual([url, 'https://example.test/hop1', 'https://example.test/hop2', 'https://example.test/hop3']);
});
test('abort interrupts source waiting and never sends another request', async () => {
  const controller = new AbortController();
  const f = setup([Response.json({ ok: 1 })], { signal: controller.signal, sleep: undefined, now: () => 0 });
  await f.fetchJson(source.id, url);
  const pending = f.fetchJson(source.id, url); controller.abort();
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' }); expect(f.calls).toHaveLength(1);
});

test('consecutive exhausted failures are per source, and a success resets that source', async () => {
  const f = setup([
    new Response(null, { status: 503 }), new Response(null, { status: 503 }), Response.json({ ok: 1 }), new Response(null, { status: 503 }),
  ], { retryDelaysMs: [] });
  await expect(f.fetchJson(source.id, url)).rejects.toMatchObject({ consecutiveFailures: 1 });
  await expect(f.fetchJson(source.id, url)).rejects.toMatchObject({ consecutiveFailures: 2 });
  expect(await f.fetchJson(source.id, url)).toEqual({ ok: 1 });
  await expect(f.fetchJson(source.id, url)).rejects.toMatchObject({ consecutiveFailures: 1 });
});

test('success from another source does not reset consecutive failures', async () => {
  const f = setup([new Response(null, { status: 503 }), Response.json({ ok: 1 }), new Response(null, { status: 503 }), new Response(null, { status: 503 })],
    { sources: demoSources, retryDelaysMs: [] });
  await expect(f.fetchJson(source.id, url)).rejects.toMatchObject({ consecutiveFailures: 1 });
  await f.fetchJson(demoSources[1].id, url);
  await expect(f.fetchJson(source.id, url)).rejects.toMatchObject({ consecutiveFailures: 2 });
  await expect(f.fetchJson(demoSources[1].id, url)).rejects.toMatchObject({ consecutiveFailures: 1 });
});
// Nachbesserung #76 (1): die Bildfelder des Moduls bleiben, Preise darin nicht; ein Cache ohne diese Felder schickt keinen ETag.
test('image fields named by the source module stay, prices inside them do not; a cache from before them is stale', async () => {
  const withImages = { ...source, images: { ...source.images!, fields: ['image'] } };
  const f = setup([Response.json({ image: { url: 'u', price: 1 }, images: 'x' }, { headers: { etag: 'v2' } })], { sources: [withImages] });
  const file = join(f.dir, source.id, `${createHash('sha256').update(url).digest('hex')}.json`);
  await import('node:fs/promises').then(fs => fs.mkdir(join(f.dir, source.id), { recursive: true }).then(() => fs.writeFile(file, JSON.stringify({ etag: 'v1', modified: null, data: {} }))));
  expect(await f.fetchJson(source.id, url)).toEqual({ image: { url: 'u' } });
  expect(new Headers(f.calls[0].init.headers).get('if-none-match')).toBeNull();
  expect(JSON.parse(await readFile(file, 'utf8'))).toMatchObject({ etag: 'v2', fields: ['image'] });
});

test('YGOPRODeck prices never reach callers or persisted cache', async () => {
  const f = setup([Response.json({card_prices:[{cardmarket_price:'9'}], card_sets:[{set_code:'X',set_price:'8'}],cardmarket_price:'7'}, {headers:{etag:'v1'}}),new Response(null,{status:304})]);
  const expected = {card_sets:[{set_code:'X'}]};
  expect(await f.fetchJson(source.id,url)).toEqual(expected);
  expect(await f.fetchJson(source.id,url)).toEqual(expected);
  const files=await readdir(join(f.dir,source.id));
  expect(await readFile(join(f.dir,source.id,files[0]),'utf8')).not.toMatch(/card_prices|set_price|cardmarket_price/);
});
