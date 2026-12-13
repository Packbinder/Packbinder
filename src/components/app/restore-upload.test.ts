import { expect, test, vi } from 'vitest';
import { uploadRestore } from './restore-upload';

const file = (bytes: number, type = 'application/json') => new File([new Uint8Array(bytes).fill(32)], 'export.json', { type });

// Review Focus 3: eine zu große Datei verlässt den Browser gar nicht erst.
test('a file over the limit is TOO_LARGE without any request', async () => {
  const fetchImpl = vi.fn<typeof fetch>();
  expect(await uploadRestore(file(30 * 1024 * 1024), 20 * 1024 * 1024, 'scope-a', fetchImpl)).toEqual({ ok: false, code: 'TOO_LARGE' });
  expect(fetchImpl).not.toHaveBeenCalled();
});

test('the count of dropped wishes reaches the form', async () => {
  const fetchImpl = vi.fn<typeof fetch>(async () => Response.json({ ok: true, data: { warnings: [], wishlistDropped: 2 } }));
  expect(await uploadRestore(file(10), 1024, 'scope-a', fetchImpl)).toEqual({ ok: true, data: { warnings: [], wishlistDropped: 2 } });
});

test('the raw file goes as application/json to POST /api/restore, not as multipart', async () => {
  const fetchImpl = vi.fn<typeof fetch>(async () => Response.json({ ok: true, data: { warnings: ['unknown-section:x'] } }));
  const f = file(10, 'image/png');
  expect(await uploadRestore(f, 1024, 'scope-a', fetchImpl)).toEqual({ ok: true, data: { warnings: ['unknown-section:x'] } });
  const [url, init] = fetchImpl.mock.calls[0];
  expect(url).toBe('/api/restore');
  expect(init).toMatchObject({ method: 'POST', credentials: 'same-origin', body: f });
  expect(new Headers(init?.headers).get('content-type')).toBe('application/json');
  expect(new Headers(init?.headers).get('x-packbinder-scope')).toBe('scope-a');
});

test('codes from the server pass through; anything else is unknown, never raw text', async () => {
  const answer = (res: Response) => uploadRestore(file(10), 1024, 'scope-a', async () => res);
  expect(await answer(Response.json({ ok: false, code: 'ALREADY_RESTORED' }, { status: 409 }))).toEqual({ ok: false, code: 'ALREADY_RESTORED' });
  expect(await answer(Response.json({ ok: false, code: 'PACKAGE_OLDER', details: { games: ['demo-game'] } }, { status: 409 }))).toEqual({ ok: false, code: 'PACKAGE_OLDER', details: { games: ['demo-game'] } });
  expect(await answer(Response.json({ ok: false, code: 'ACCOUNT_CHANGED' }, { status: 409 }))).toEqual({ ok: false, code: 'ACCOUNT_CHANGED' });
  expect(await answer(new Response('<html>Bad Gateway</html>', { status: 502 }))).toEqual({ ok: false, code: 'unknown' });
  expect(await answer(Response.json({ ok: false, code: 'lower case text' }, { status: 400 }))).toEqual({ ok: false, code: 'unknown' });
  expect(await uploadRestore(file(10), 1024, 'scope-a', async () => { throw new TypeError('network'); })).toEqual({ ok: false, code: 'unknown' });
});
