import { mkdir, readdir, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { imageGet, imageRuntime } from '../../../tests/helpers/images';
import { TINY_WEBP } from '../../../tests/helpers/image-server';
import { IMAGE_CHUNK, webp } from '../../../tests/helpers/photos';
import { GET } from '../../app/api/images/catalog/[itemId]/[size]/route';
import { catalogGame, catalogItem } from '../db/schema/catalog';
import { catalogImageBytes, catalogImagePaths, imageAttributions, removeCatalogImages } from './catalog';
import { createSourceLimiter, LimiterSkipped } from './download';
import { setImageSourceEnabled, setImagesEnabled } from './settings';
import { deleteCatalogImages, imageAdminState } from './admin';

// Adresse eines Objekts über den Stapelhelfer der Seiten (es gibt keinen Einzelhelfer).
const imagePath = (db: Parameters<typeof catalogImagePaths>[0], item: { id: string }, size: 'small' | 'large', language?: string) =>
  catalogImagePaths(db, [{ id: item.id, ...(language ? { language } : {}) }], size).src.get(language ? `${item.id}\t${language}` : item.id) ?? null;
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });
const call = (itemId: string, size: string, cookie?: Headers, etag?: string, query = '') => GET(imageGet(`/api/images/catalog/${itemId}/${size}${query}`, cookie, etag), { params: Promise.resolve({ itemId, size }) });
async function files(dir: string): Promise<string[]> {
  try { return (await readdir(join(dir, 'images', 'catalog'), { recursive: true, withFileTypes: true })).filter(e => e.isFile()).map(e => e.name); } catch { return []; }
}
async function setup(env: Record<string, string> = {}, opts: { delayMs?: number } = {}) {
  const dir = tmp(); const s = await imageRuntime({ dir, cleanup, env, ...opts });
  await setImagesEnabled(s.admin.ctx, true);
  return { ...s, dir };
}

test('first request loads from the source, the second comes from the store; ETag gives 304', async () => {
  const { server, items, admin, dir } = await setup();
  const first = await call(items[0].id, 'small', admin.cookie);
  expect(first.status).toBe(200);
  expect(first.headers.get('content-type')).toBe('image/webp');
  expect(first.headers.get('cache-control')).toBe('private, no-cache');
  expect(Buffer.from(await first.arrayBuffer())).toEqual(TINY_WEBP);
  const etag = first.headers.get('etag')!;
  expect((await call(items[0].id, 'small', admin.cookie)).status).toBe(200);
  expect((await call(items[0].id, 'small', admin.cookie, etag)).status).toBe(304);
  expect(server.requests.map(r => r.path)).toEqual(['/c1/small']);
  expect(await files(dir)).toHaveLength(1);
  expect(await catalogImageBytes()).toBe(TINY_WEBP.length);
});

test('without a session there is no image and no source request', async () => {
  const { server, items } = await setup();
  expect((await call(items[0].id, 'small')).status).toBeGreaterThanOrEqual(400);
  expect(server.requests).toEqual([]);
});

test('switching images, the source or the game off gives the placeholder at once, also for a known ETag', async () => {
  const { rt, items, admin } = await setup();
  const etag = (await call(items[0].id, 'small', admin.cookie)).headers.get('etag')!;
  await setImageSourceEnabled(admin.ctx, 'demo-source', false);
  expect((await call(items[0].id, 'small', admin.cookie, etag)).status).toBe(404);
  await setImageSourceEnabled(admin.ctx, 'demo-source', true);
  expect((await call(items[0].id, 'small', admin.cookie, etag)).status).toBe(304);
  rt.db.update(catalogGame).set({ enabled: false }).where(eq(catalogGame.id, 'demo-game')).run();
  expect((await call(items[0].id, 'small', admin.cookie, etag)).status).toBe(404);
  rt.db.update(catalogGame).set({ enabled: true }).where(eq(catalogGame.id, 'demo-game')).run();
  await setImagesEnabled(admin.ctx, false);
  expect((await call(items[0].id, 'small', admin.cookie, etag)).status).toBe(404);
  expect(imagePath(rt.db, items[0], 'small')).toBeNull();
});

test.each([
  ['foreign host', (port: number) => (_: unknown, res: import('node:http').ServerResponse) => res.writeHead(302, { location: `http://localhost:${port}/c1/small` }).end()],
  ['redirect outside', () => (_: unknown, res: import('node:http').ServerResponse) => res.writeHead(302, { location: 'https://evil.example/x.webp' }).end()],
  ['oversize', () => (_: unknown, res: import('node:http').ServerResponse) => res.writeHead(200, { 'content-type': 'image/webp' }).end(Buffer.concat([TINY_WEBP, Buffer.alloc(3 * 1024 * 1024)]))],
  ['wrong type', () => (_: unknown, res: import('node:http').ServerResponse) => res.writeHead(200, { 'content-type': 'image/webp' }).end('<svg xmlns="http://www.w3.org/2000/svg"/>')],
  ['server error', () => (_: unknown, res: import('node:http').ServerResponse) => res.writeHead(500).end()],
])('%s gives the placeholder and stores nothing; the failure is remembered for an hour', async (_name, route) => {
  const { server, items, admin, dir } = await setup();
  server.routes.set('/c1/small', route(server.port));
  expect((await call(items[0].id, 'small', admin.cookie)).status).toBe(404);
  const count = server.requests.length;
  expect((await call(items[0].id, 'small', admin.cookie)).status).toBe(404);
  expect(server.requests.length).toBe(count);
  expect(await files(dir)).toEqual([]);
});

test('concurrent requests for the same image load it once; the language falls back to the default', async () => {
  const { server, items, admin } = await setup({}, { delayMs: 80 });
  server.routes.set('/de/c2/small', (_, res) => res.writeHead(404).end());
  const results = await Promise.all(Array.from({ length: 6 }, () => call(items[1].id, 'small', admin.cookie, undefined, '?lang=de')));
  expect(results.map(r => r.status)).toEqual(Array(6).fill(200));
  expect(server.requests.map(r => r.path)).toEqual(['/de/c2/small', '/c2/small']);
});

test('objects without an image source have no address and no source request', async () => {
  const { rt, server, items, admin } = await setup();
  rt.db.update(catalogItem).set({ imageRef: null }).where(eq(catalogItem.id, items[2].id)).run();
  const item = rt.db.select().from(catalogItem).where(eq(catalogItem.id, items[2].id)).get()!;
  expect(imagePath(rt.db, item, 'small')).toBeNull();
  expect(imagePath(rt.db, items[0], 'large', 'de')).toBe(`/api/images/catalog/${items[0].id}/large?lang=de`);
  expect((await call(items[2].id, 'small', admin.cookie)).status).toBe(404);
  expect((await call('unknown', 'small', admin.cookie)).status).toBe(404);
  expect((await call(items[0].id, 'huge', admin.cookie)).status).toBe(404);
  expect(server.requests).toEqual([]);
});

test('without a limit the store grows; with a limit the images shown least recently are removed', async () => {
  const big = Buffer.concat([TINY_WEBP, Buffer.alloc(600 * 1024)]);
  for (const limit of [null, '1']) {
    const { server, items, admin, dir } = await setup(limit ? { IMAGE_CACHE_MAX_MB: limit } : {});
    for (const n of [1, 2, 3]) server.routes.set(`/c${n}/large`, (_, res) => res.writeHead(200).end(big));
    expect((await call(items[0].id, 'large', admin.cookie)).status).toBe(200);
    const [first] = (await readdir(join(dir, 'images', 'catalog'), { recursive: true, withFileTypes: true })).filter(e => e.isFile());
    await utimes(join(first.parentPath, first.name), new Date(2020, 0, 1), new Date(2020, 0, 1));
    expect((await call(items[1].id, 'large', admin.cookie)).status).toBe(200);
    expect(await files(dir)).toHaveLength(limit ? 1 : 2);
    if (limit) expect(await files(dir)).not.toContain(first.name);
    await removeCatalogImages(); expect(await files(dir)).toEqual([]);
    vi.unstubAllEnvs(); await cleanupNow();
  }
});
async function cleanupNow() { const { stopRuntime } = await import('../runtime'); await stopRuntime(); }

test('a symlink in the image folder aborts before anything is written', async () => {
  const { server, items, admin, dir } = await setup();
  const outside = tmp(); await mkdir(join(dir, 'images'), { recursive: true });
  await symlink(outside, join(dir, 'images', 'catalog'));
  expect((await call(items[0].id, 'small', admin.cookie)).status).toBe(500);
  expect(await readdir(outside)).toEqual([]);
  expect(server.requests).toEqual([]);
});

test('too little free space stops downloads, existing images stay available', async () => {
  const { server, items, admin, rt } = await setup();
  expect((await call(items[0].id, 'small', admin.cookie)).status).toBe(200);
  rt.config.imageMinFreeMb = Number.MAX_SAFE_INTEGER;
  expect((await call(items[1].id, 'small', admin.cookie)).status).toBe(404);
  expect((await call(items[0].id, 'small', admin.cookie)).status).toBe(200);
  expect(server.requests.map(r => r.path)).toEqual(['/c1/small']);
});

// #99: Abstände per Wanduhr waren instabil (libuv stellt Timer nach der zwischengespeicherten Schleifenzeit, Date.now() läuft daneben; 17 statt
// 18 ms in der CI). Gemessen wird deshalb auf der künstlichen Uhr. `node:timers/promises` fälscht Vitest nicht; der Limiter schläft hier über
// das globale `setTimeout` (gleiches Verhalten, aber fälschbar) und wird dafür frisch geladen.
test('the source limiter keeps concurrency and the minimum interval', async () => {
  vi.resetModules();
  vi.doMock('node:timers/promises', async importOriginal => ({ ...await importOriginal<object>(), setTimeout: (ms: number) => new Promise<void>(r => setTimeout(r, ms)) }));
  try {
    const { createSourceLimiter: limiter } = await import('./download');
    vi.useFakeTimers({ now: 0 });
    const run = limiter(4); let active = 0; let max = 0; const starts: number[] = [];
    const all = Promise.all(Array.from({ length: 10 }, () => run('s', 20, async () => {
      starts.push(Date.now()); active++; max = Math.max(max, active); await new Promise(r => setTimeout(r, 30)); active--;
    })));
    await vi.runAllTimersAsync(); await all;
    expect(max).toBeLessThanOrEqual(4);
    expect(starts).toEqual([0, 20, 40, 60, 80, 100, 120, 140, 160, 180]);
  } finally { vi.doUnmock('node:timers/promises'); vi.resetModules(); }
});

// #99: Ohne blockierte Arbeiten erreicht der Abstandstest die Parallelitätsgrenze nicht.
test('the source limiter starts a fifth blocked work only after one of four is released', async () => {
  const run = createSourceLimiter();
  const starts: number[] = [];
  const releases: (() => void)[] = [];
  const work = (id: number) => run('s', 0, async () => {
    starts.push(id);
    await new Promise<void>(resolve => { releases[id] = resolve; });
  });
  const jobs = Array.from({ length: 5 }, (_, id) => work(id));
  try {
    // Ein kompletter Event-Loop-Durchlauf lässt auch einen unbeschränkten fünften Start sichtbar werden.
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(starts).toEqual([0, 1, 2, 3]);
    releases[0]();
    await jobs[0];
    expect(starts).toEqual([0, 1, 2, 3, 4]);
  } finally {
    for (const release of releases) release();
    await Promise.all(jobs);
  }
});

// Security-Check TCG-5: Die Schlange je Quelle ist begrenzt; darüber endet ein Abruf sofort, ohne zu warten und ohne Abstand zu belegen.
test('the source limiter refuses a call beyond the queue limit at once, without taking an interval', async () => {
  const run = createSourceLimiter(1, 2); let release!: () => void; const hold = new Promise<void>(r => { release = r; }); const done: number[] = [];
  const first = run('s', 1_000, () => hold);
  const queued = [1, 2].map(n => run('s', 0, async () => { done.push(n); }));
  const started = Date.now();
  await expect(run('s', 0, async () => { done.push(3); })).rejects.toBeInstanceOf(LimiterSkipped);
  expect(Date.now() - started).toBeLessThan(100);
  await expect(run('other', 0, async () => 'free')).resolves.toBe('free');
  release(); await first; await Promise.all(queued);
  expect(done).toEqual([1, 2]);
});

test('only admins switch images and delete copies; unknown sources are rejected; own photos stay', async () => {
  const { items, admin, other, dir } = await setup();
  await expect(setImagesEnabled(other.ctx, false)).rejects.toMatchObject({ body: { code: 'FORBIDDEN' } });
  await expect(setImageSourceEnabled(admin.ctx, 'cardmarket', false)).rejects.toMatchObject({ body: { code: 'NOT_FOUND' } });
  await expect(deleteCatalogImages(other.ctx)).rejects.toMatchObject({ body: { code: 'FORBIDDEN' } });
  await expect(imageAdminState(other.ctx)).rejects.toMatchObject({ body: { code: 'FORBIDDEN' } });
  expect((await call(items[0].id, 'small', admin.cookie)).status).toBe(200);
  await mkdir(join(dir, 'images', 'user', 'u'), { recursive: true }); await writeFile(join(dir, 'images', 'user', 'u', 'e.webp'), TINY_WEBP);
  expect(await imageAdminState(admin.ctx)).toMatchObject({ enabled: true, bytes: TINY_WEBP.length, maxMb: null, lowSpace: null, sources: expect.arrayContaining([expect.objectContaining({ id: 'demo-source', enabled: true })]) });
  await deleteCatalogImages(admin.ctx);
  expect(await files(dir)).toEqual([]);
  expect((await stat(join(dir, 'images', 'user', 'u', 'e.webp'))).isFile()).toBe(true);
});

test('page helper returns addresses in one pass with the shown sources; the Lorcana notice comes with its attribution', async () => {
  const { rt, items, admin } = await setup();
  const result = catalogImagePaths(rt.db, [{ id: items[0].id }, { id: items[1].id, language: 'de' }, { id: 'unknown' }], 'small');
  expect(Object.fromEntries(result.src)).toEqual({ [items[0].id]: `/api/images/catalog/${items[0].id}/small`, [`${items[1].id}\tde`]: `/api/images/catalog/${items[1].id}/small?lang=de` });
  expect(result.sources).toEqual(['demo-source']);
  expect(imageAttributions(['demo-source'], 'de')).toEqual(['Bilder: Testquelle']);
  expect(imageAttributions(['lorcanajson'], 'en')).toEqual(['Images: LorcanaJSON', 'Lorcana images are not published or endorsed by Disney or Ravensburger.']);
  await setImagesEnabled(admin.ctx, false);
  expect(catalogImagePaths(rt.db, [{ id: items[0].id }], 'small')).toEqual({ src: new Map(), sources: [] });
});

// Dritte Nachbesserung #76: Next.js lädt dieses Modul für API-Routen und SSR/Server Actions getrennt. Laufende Abrufe und gemerkte
// Fehlschläge gelten trotzdem prozessweit; die zweite Instanz entsteht über `vi.resetModules` und einen erneuten Import.
test('a second module instance shares running downloads and remembered failures', async () => {
  const { server, items, admin } = await setup({}, { delayMs: 80 });
  server.routes.set('/c2/small', (_, res) => res.writeHead(500).end());
  vi.resetModules();
  const { GET: second } = await import('../../app/api/images/catalog/[itemId]/[size]/route');
  const callSecond = (itemId: string) => second(imageGet(`/api/images/catalog/${itemId}/small`, admin.cookie), { params: Promise.resolve({ itemId, size: 'small' }) });
  expect((await Promise.all([call(items[0].id, 'small', admin.cookie), callSecond(items[0].id)])).map(r => r.status)).toEqual([200, 200]);
  await call(items[1].id, 'small', admin.cookie); await callSecond(items[1].id);
  expect(server.requests.map(r => r.path)).toEqual(['/c1/small', '/c2/small']);
});

// Codeprüfung 02.11.2026 (medium): der ETag folgt dem Inhalt; eine neue Fassung unter derselben Adresse ist kein 304.
test('the ETag follows the image bytes, not the address', async () => {
  const { server, items, admin } = await setup();
  const first = await call(items[0].id, 'small', admin.cookie); const etag = first.headers.get('etag')!;
  const other = webp([IMAGE_CHUNK, ['ICCP', Buffer.from('xy')]]);
  server.routes.set('/c1/small', (_req, res) => { res.writeHead(200, { 'content-type': 'image/webp', 'content-length': other.length }).end(other); });
  await removeCatalogImages();
  const second = await call(items[0].id, 'small', admin.cookie, etag);
  expect(second.status).toBe(200);
  expect(Buffer.from(await second.arrayBuffer())).toEqual(other);
  expect(second.headers.get('etag')).not.toBe(etag);
  expect((await call(items[0].id, 'small', admin.cookie, second.headers.get('etag')!)).status).toBe(304);
});
