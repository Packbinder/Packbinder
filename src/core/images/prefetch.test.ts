import { afterEach, expect, test, vi } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { envFor } from '../../../tests/helpers/auth';
import { imageRuntime } from '../../../tests/helpers/images';
import { TINY_WEBP } from '../../../tests/helpers/image-server';
import { stopRuntime } from '../runtime';
import { resetImageState } from './catalog';
import { runImagePrefetch } from './prefetch';
import { setImagesEnabled } from './settings';

const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());
async function setup(cards = 3) {
  const dir = tmp(); const s = await imageRuntime({ dir, cleanup, cards });
  await setImagesEnabled(s.admin.ctx, true);
  return { ...s, dir, env: envFor(dir) };
}
const fast = { pauseMs: 40, backoffMs: 10 };

test('refused while the app runs; usage, images off and switched-off game end with a code', async () => {
  const { env, admin } = await setup();
  expect(await runImagePrefetch(['--game', 'demo-game'], env)).toEqual({ code: 2, output: { status: 'app-running' } });
  await setImagesEnabled(admin.ctx, false); await stopRuntime();
  expect((await runImagePrefetch([], env)).output.status).toBe('usage');
  expect((await runImagePrefetch(['--game', 'demo-game', '--size', 'huge'], env)).output.status).toBe('usage');
  expect(await runImagePrefetch(['--game', 'demo-game'], env)).toEqual({ code: 1, output: { status: 'images-off' } });
});

test('one image per request with a pause, skips stored images, reports only counts', async () => {
  const { env, server } = await setup(); await stopRuntime(); resetImageState();
  const result = await runImagePrefetch(['--game', 'demo-game'], env, { timing: fast });
  expect(result).toEqual({ code: 0, output: { status: 'done', items: 3, loaded: 3, stored: 0, failed: 0, none: 0, bytes: expect.any(Number) } });
  expect(server.maxActive()).toBe(1);
  const at = server.requests.map(r => r.at);
  for (let i = 1; i < at.length; i++) expect(at[i] - at[i - 1]).toBeGreaterThanOrEqual(35);
  expect(JSON.stringify(result.output)).not.toMatch(/c1|card-|01K/);
  expect((await runImagePrefetch(['--game', 'demo-game'], env, { timing: fast })).output).toMatchObject({ loaded: 0, stored: 3 });
  expect(server.requests).toHaveLength(3);
});

test('429 and 5xx back off with growing waits, then the image counts as failed', async () => {
  const { env, server } = await setup(2); await stopRuntime(); resetImageState();
  let calls = 0;
  server.routes.set('/c1/small', (_, res) => { calls++; res.writeHead(calls < 3 ? 429 : 200).end(calls < 3 ? '' : undefined); });
  server.routes.set('/c2/small', (_, res) => res.writeHead(503).end());
  const waits: number[] = [];
  const result = await runImagePrefetch(['--game', 'demo-game'], env, { timing: { ...fast, retries: 2 }, sleep: async ms => { waits.push(ms); await new Promise(r => setTimeout(r, Math.min(ms, 5))); } });
  expect(result.output).toMatchObject({ status: 'done', failed: 2, loaded: 0 });
  expect(waits.filter(w => w === 10 || w === 20)).toEqual([10, 20, 10, 20]);
  expect(server.requests.filter(r => r.path === '/c2/small')).toHaveLength(3);
});

test('abort stops at once without a half file; a second run resumes and loads only what is missing', async () => {
  const { env, server } = await setup(); await stopRuntime(); resetImageState();
  const controller = new AbortController();
  server.routes.set('/c1/small', (_, res) => { controller.abort(); res.writeHead(200).end(TINY_WEBP); });
  const first = await runImagePrefetch(['--game', 'demo-game'], env, { signal: controller.signal, timing: fast });
  expect(first).toMatchObject({ code: 130, output: { status: 'aborted' } });
  expect(server.requests.map(r => r.path)).toEqual(['/c1/small']);
  server.routes.delete('/c1/small');
  // Das abgebrochene Bild fehlt noch (keine halbe Datei); der zweite Lauf lädt alle drei, ein dritter nichts mehr.
  expect(await runImagePrefetch(['--game', 'demo-game'], env, { timing: fast })).toMatchObject({ code: 0, output: { status: 'done', items: 3, loaded: 3, stored: 0 } });
  expect(await runImagePrefetch(['--game', 'demo-game'], env, { timing: fast })).toMatchObject({ code: 0, output: { status: 'done', loaded: 0, stored: 3 } });
  expect(server.requests.map(r => r.path)).toEqual(['/c1/small', '/c1/small', '/c2/small', '/c3/small']);
});
