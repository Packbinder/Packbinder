import { createServer } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, test, vi } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { scaled } from '../../../tests/helpers/time';
import { imageCard, imageGet, imageRuntime } from '../../../tests/helpers/images';
import { applyBatch, createApplyRun } from '../catalog/apply';
import { moduleFixture } from '../../../tests/helpers/catalog';
import { GET } from '../../app/api/images/catalog/[itemId]/[size]/route';
import { catalogItem } from '../db/schema/catalog';
import { catalogImagePaths, imageCandidates, MIRROR_TRIP } from './catalog';
import { MIRROR_ID, setImageSourceEnabled, setImagesEnabled } from './settings';
import { TINY_WEBP } from '../../../tests/helpers/image-server';
import { addEntry } from '../collection/commands';
import { confirmPhotoRelease, listPhotoReleases } from '../collection/confirm';
import { savePhoto } from '../collection/photos';
import { setConfirmationSettings } from '../settings';
import { SHARED_PHOTOS } from './catalog';
import { requestPhotoRelease } from './shared';

// Kartenbilder über den Spiegel (Spec Karten §2, K4): bei Karten kommt der Spiegel zuerst, dann die Quelle des Verweises; ohne Verweis
// trägt der Spiegel allein. Kurze Frist (2 s) und eine Minute Pause nach mehreren Fehlschlägen in Folge. Nur lokale Testserver.
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
const call = (itemId: string, cookie: Headers, query = '') => GET(imageGet(`/api/images/catalog/${itemId}/small${query}`, cookie), { params: Promise.resolve({ itemId, size: 'small' }) });

async function setup(cards = 3) {
  const dir = tmp(); const s = await imageRuntime({ dir, cleanup, cards });
  await setImagesEnabled(s.admin.ctx, true);
  // Karte ohne Verweis (kommt nur über den Spiegel).
  applyBatch(s.rt.db, createApplyRun(moduleFixture, { now: new Date() }), [imageCard(900, '')]);
  const bare = s.rt.db.select().from(catalogItem).all().find(i => i.number === '900')!;
  const mirror = (url = `${s.server.url}mirror/`) => { s.rt.config.imageMirror = { url, token: 'synthetic-mirror-token' }; };
  return { ...s, dir, bare, mirror };
}
/** Spiegel, der nie antwortet; zählt die Anfragen. */
async function hangingMirror() {
  const requests: string[] = [];
  const server = createServer(req => { requests.push(req.url!); });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  cleanup(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, requests };
}
const urls = (db: Parameters<typeof imageCandidates>[0], item: Parameters<typeof imageCandidates>[1], language?: string) => imageCandidates(db, item, 'small', language).map(c => c.url);

test('cards: the mirror comes first, then the source of the reference; without a mirror nothing changes; the mirror alone gives an address', async () => {
  const { rt, server, items, bare, mirror, admin } = await setup();
  const card = items[0];
  expect(urls(rt.db, card, 'de')).toEqual([`${server.url}de/c1/small`, `${server.url}c1/small`]);
  expect(catalogImagePaths(rt.db, [{ id: bare.id }], 'small').src.size).toBe(0);
  mirror();
  expect(urls(rt.db, card, 'de')).toEqual([`${server.url}mirror/${card.id}/small.webp`, `${server.url}de/c1/small`, `${server.url}c1/small`]);
  expect(urls(rt.db, bare)).toEqual([`${server.url}mirror/${bare.id}/small.webp`]);
  const paths = catalogImagePaths(rt.db, [{ id: bare.id }], 'small');
  expect(paths.src.get(bare.id)).toBe(`/api/images/catalog/${encodeURIComponent(bare.id)}/small`);
  expect(paths.sources).toEqual([MIRROR_ID]);
  // Spiegel ausgeschaltet: wieder wie ohne Spiegel.
  await setImageSourceEnabled(admin.ctx, MIRROR_ID, false);
  expect(urls(rt.db, card, 'de')).toEqual([`${server.url}de/c1/small`, `${server.url}c1/small`]);
  const res = await call(bare.id, admin.cookie);
  expect(res.status).toBe(404);
  await setImageSourceEnabled(admin.ctx, MIRROR_ID, true);
  const mirrored = await call(bare.id, admin.cookie);
  expect(mirrored.status).toBe(200); expect(mirrored.headers.get('x-image-source')).toBe(MIRROR_ID);
  expect(server.requests.at(-1)).toEqual(expect.objectContaining({ path: `/mirror/${bare.id}/small.webp`, authorization: 'Bearer synthetic-mirror-token' }));
});

test('a missing, failing or slow mirror falls back to the source of the reference', async () => {
  const { server, items, mirror, admin } = await setup();
  mirror();
  const reply = (status: number) => (_req: unknown, res: import('node:http').ServerResponse) => { res.writeHead(status).end(); };
  server.routes.set(`/mirror/${items[0].id}/small.webp`, reply(404));
  server.routes.set(`/mirror/${items[1].id}/small.webp`, reply(503));
  server.routes.set(`/mirror/${items[2].id}/small.webp`, () => undefined);
  const started = Date.now();
  for (const item of items) {
    const res = await call(item.id, admin.cookie, '?lang=en');
    expect(res.status, item.number ?? '').toBe(200); expect(res.headers.get('x-image-source')).toBe('demo-source');
  }
  // Nur die hängende Antwort kostet Zeit, und höchstens die kurze Frist.
  expect(Date.now() - started).toBeLessThan(scaled(5_000));
  expect(server.requests.map(r => r.path)).toEqual(expect.arrayContaining([`/mirror/${items[2].id}/small.webp`, '/en/c3/small']));
});

test('a stored copy is delivered without asking the mirror', async () => {
  const { server, items, mirror, admin } = await setup();
  expect((await call(items[0].id, admin.cookie)).headers.get('x-image-source')).toBe('demo-source');
  mirror(); const before = server.requests.length;
  const res = await call(items[0].id, admin.cookie);
  expect(res.status).toBe(200); expect(res.headers.get('x-image-source')).toBe('demo-source');
  expect(server.requests.slice(before)).toEqual([]);
});

test('a whole list page with a hanging mirror stays quick: after a few failures in a row the mirror pauses for a minute', async () => {
  const { rt, items, mirror, admin, server } = await setup(50);
  const hang = await hangingMirror(); mirror(hang.url);
  const started = Date.now();
  const results = await Promise.all(items.map(item => call(item.id, admin.cookie)));
  const ms = Date.now() - started;
  expect(results.map(r => r.headers.get('x-image-source'))).toEqual(items.map(() => 'demo-source'));
  // Ohne Pause wären es 50 / 4 × 2 s ≈ 26 s; mit Pause eine Runde von vier Anfragen und danach nur die Quelle.
  expect(ms).toBeLessThan(scaled(8_000));
  expect(hang.requests.length).toBeLessThanOrEqual(4 + MIRROR_TRIP.failures);
  // Eine weitere Karte ohne Kopie fragt in der Pause gar nicht beim Spiegel.
  applyBatch(rt.db, createApplyRun(moduleFixture, { now: new Date() }), [imageCard(901)]);
  const late = rt.db.select().from(catalogItem).all().find(i => i.number === '901')!;
  const asked = hang.requests.length;
  expect((await call(late.id, admin.cookie)).headers.get('x-image-source')).toBe('demo-source');
  expect(hang.requests.length).toBe(asked);
  // Nach der Minute fragt die App wieder.
  const now = Date.now(); vi.spyOn(Date, 'now').mockReturnValue(now + MIRROR_TRIP.pauseMs + 1);
  applyBatch(rt.db, createApplyRun(moduleFixture, { now: new Date() }), [imageCard(902)]);
  const later = rt.db.select().from(catalogItem).all().find(i => i.number === '902')!;
  expect((await call(later.id, admin.cookie)).headers.get('x-image-source')).toBe('demo-source');
  expect(hang.requests.length).toBe(asked + 1);
  expect(server.requests.some(r => r.path === '/c902/small')).toBe(true);
}, scaled(30_000));

test('sealed keeps its order and the long time limit; the mirror stays the last stage', async () => {
  const { rt, server, mirror } = await setup();
  mirror();
  const sealed = { ...rt.db.select().from(catalogItem).all()[0], kind: 'sealed' as const, imageRef: null, fieldOrigin: {} };
  const candidates = imageCandidates(rt.db, sealed, 'small');
  expect(candidates.map(c => c.url)).toEqual([`${server.url}mirror/${sealed.id}/small.webp`]);
  expect(candidates[0].timeoutMs).toBeUndefined();
});

// Spec Katalog korrigieren §5 (Abnahme 8): die Fotofreigabe gilt auch für Karten; ein freigegebenes Foto kommt vor Spiegel und Quellbild.
test('a released photo of a card entry comes before mirror and source image once confirmed', async () => {
  const { rt, items, mirror, admin, other } = await setup(1);
  mirror(); const card = items[0];
  await setConfirmationSettings(admin.ctx, { confirmMinAgeDays: 0, confirmMinEntries: 0 });
  const entry = (await addEntry(other.ctx, { itemId: card.id, quantity: 1, language: 'en', variant: 'plain', condition: 'NM' }) as { entry: { id: string } }).entry.id;
  await addEntry(admin.ctx, { itemId: card.id, quantity: 1, language: 'en', variant: 'plain', condition: 'NM' });
  await savePhoto(other.ctx, entry, TINY_WEBP);
  await requestPhotoRelease(other.ctx, entry, true);
  const [release] = await listPhotoReleases(admin.ctx);
  expect(release).toEqual(expect.objectContaining({ itemId: card.id }));
  await confirmPhotoRelease(admin.ctx, release.id);
  const res = await call(card.id, admin.cookie);
  expect(res.status).toBe(200); expect(res.headers.get('x-image-source')).toBe(SHARED_PHOTOS);
  expect(Buffer.from(await res.arrayBuffer())).toEqual(TINY_WEBP);
  expect(catalogImagePaths(rt.db, [{ id: card.id }], 'small').sources[0]).toBe(SHARED_PHOTOS);
});

test('non-admin never receives cached private mirror images for cards or sealed', async () => {
  const { rt, items, bare, mirror, admin, other } = await setup(1);
  mirror();
  for (const item of [items[0], bare]) {
    expect((await call(item.id, admin.cookie)).headers.get('x-image-source')).toBe(MIRROR_ID);
    const res = await call(item.id, other.cookie);
    if (item.id === bare.id) expect(res.status).toBe(404);
    else {
      expect(res.headers.get('x-image-source')).toBe('demo-source');
      expect(res.headers.get('cache-control')).toBe('private, no-cache');
    }
  }
  rt.db.$client.prepare("UPDATE catalog_item SET kind = 'sealed', image_ref = NULL WHERE id = ?").run(items[0].id);
  expect((await call(items[0].id, other.cookie)).status).toBe(404);
  expect((await call(items[0].id, admin.cookie)).headers.get('x-image-source')).toBe(MIRROR_ID);
}, scaled(20_000));
