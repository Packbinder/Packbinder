import { afterEach, expect, test, vi } from 'vitest';
import { checkPublicCatalog } from './check-public-catalog.mjs';
afterEach(() => vi.unstubAllGlobals());
test('publication requires an accessible latest.json naming a catalog package', async () => {
  const fetcher = vi.fn().mockResolvedValue(Response.json({ format: 1, version: '20261128.1' }));
  vi.stubGlobal('fetch', fetcher);
  await expect(checkPublicCatalog()).resolves.toBe('20261128.1');
  expect(fetcher).toHaveBeenCalledWith('https://data.packbinder.com/catalog/v1/latest.json', expect.anything());
});
test.each([new Response(null, { status: 404 }), Response.json({ format: 1 }), Response.json({ format: 1, version: '../other' }), Response.json({ format: 2, version: '20261128.1' }), new Response('not json')])('missing or invalid package pointer blocks publication', async response => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
  await expect(checkPublicCatalog()).rejects.toThrow('Öffentliches Image wird nicht veröffentlicht');
});
test('network failure blocks publication with an actionable error', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
  await expect(checkPublicCatalog()).rejects.toThrow('latest.json');
});
