import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { imageGet, imageRuntime, type ImageAccount } from '../../../tests/helpers/images';
import { TINY_WEBP } from '../../../tests/helpers/image-server';
import { IMAGE_CHUNK, webp } from '../../../tests/helpers/photos';
import { GET as catalogGet } from '../../app/api/images/catalog/[itemId]/[size]/route';
import { GET as releaseGet } from '../../app/api/images/release/[id]/route';
import { applyBatch, createApplyRun } from '../catalog/apply';
import { moduleFixture } from '../../../tests/helpers/catalog';
import { deleteAccount } from '../auth/account';
import { addEntry } from '../collection/commands';
import { confirmPhotoRelease, listPhotoReleases } from '../collection/confirm';
import { savePhoto } from '../collection/photos';
import { catalogItem, catalogPriceKey, catalogSharedPhoto, sourceProduct } from '../db/schema/catalog';
import { gameModules } from '../modules/games';
import { setConfirmationSettings, setSourceEnabled } from '../settings';
import { catalogImagePaths, imageAttributions, imageCandidates, SHARED_PHOTOS } from './catalog';
import * as download from './download';
import { refreshProductImages } from './products';
import { removeSharedPhoto, requestPhotoRelease } from './shared';
import { MIRROR_ID, setImageSourceEnabled, setImagesEnabled } from './settings';

// Adresse eines Objekts über den Stapelhelfer der Seiten (es gibt keinen Einzelhelfer).
const imagePath = (db: Parameters<typeof catalogImagePaths>[0], item: { id: string }, size: 'small' | 'large', language?: string) =>
  catalogImagePaths(db, [{ id: item.id, ...(language ? { language } : {}) }], size).src.get(language ? `${item.id}\t${language}` : item.id) ?? null;
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());
const CDN = 'https://tcgplayer-cdn.tcgplayer.com/product/';
const sealed = (name: string, key: string, set = true) => ({ type: 'sealed' as const, nameEn: name, category: { source: 'cardmarket', value: 'Box' }, keys: [{ source: 'cardmarket', externalId: key }], priceKeys: [],
  ...(set ? { setKey: { source: 'demo-source', externalId: 'set' } } : {}), origin: { nameEn: 'cardmarket', keys: 'cardmarket', category: 'packbinder', priceKeys: 'packbinder', ...(set ? { setKey: 'packbinder' } : {}) } });
async function setup() {
  const dir = tmp(); const s = await imageRuntime({ dir, cleanup, cards: 1 });
  const db = s.rt.db;
  applyBatch(db, createApplyRun(moduleFixture, { now: new Date() }), [sealed('Synthetic Box', 's1'), sealed('Synthetic Booster', 's2'), sealed('Synthetic Tin', 's3'), sealed('Synthetic Deck', 's4', false), sealed('Synthetic German Box', 's5')]);
  const item = (name: string) => db.select().from(catalogItem).where(and(eq(catalogItem.nameEn, name), eq(catalogItem.kind, 'sealed'))).get()!;
  const [box, booster, tin, deck, german] = ['Synthetic Box', 'Synthetic Booster', 'Synthetic Tin', 'Synthetic Deck', 'Synthetic German Box'].map(item);
  db.update(catalogItem).set({ languages: ['de'] }).where(eq(catalogItem.id, german.id)).run();
  db.insert(catalogPriceKey).values({ itemId: box.id, variant: '', source: 'tcgcsv', externalId: '555:Normal', field: 'marketPrice' }).run();
  const product = (ref: string, name: string, groupName: string) => db.insert(sourceProduct).values({ source: 'tcgcsv', gameId: 'demo-game', externalId: ref, imageRef: ref, nameKey: name.toLowerCase(), groupId: groupName, groupName, groupCode: null, fetchedAt: 'now' }).run();
  product('555', 'Other product', 'Elsewhere'); product('556', 'Synthetic Box', 'Demo Set');
  product('557', 'Synthetic Booster', 'Demo Set'); product('558', 'Synthetic Booster', 'Elsewhere');
  product('559', 'Synthetic Tin', 'Demo Set'); product('560', 'Synthetic Tin', 'Demo Set');
  product('561', 'Synthetic Deck', 'Elsewhere'); product('562', 'Synthetic German Box', 'Demo Set');
  await setImagesEnabled(s.admin.ctx, true); await setSourceEnabled(s.admin.ctx, 'tcgcsv', true);
  s.rt.config.imageMirror = { url: `${s.server.url}mirror/`, token: 'synthetic-mirror-token' };
  return { ...s, dir, db, box: item('Synthetic Box'), booster, tin, deck, german: item('Synthetic German Box') };
}
const urls = (db: Parameters<typeof imageCandidates>[0], item: Parameters<typeof imageCandidates>[1]) => imageCandidates(db, item, 'small').map(c => c.url);

test('rank: TCGCSV, then mirror; each stage switches off on its own', async () => {
  const { db, rt, box, server, admin } = await setup();
  const mirror = `${server.url}mirror/${box.id}/small.webp`;
  expect(urls(db, box)).toEqual([`${CDN}555_200w.jpg`, mirror]);
  await setImageSourceEnabled(admin.ctx, 'tcgcsv', false);
  expect(urls(db, box)).toEqual([mirror]);
  await setImageSourceEnabled(admin.ctx, 'tcgcsv', true); await setSourceEnabled(admin.ctx, 'tcgcsv', false);
  expect(urls(db, box)).toEqual([mirror]);
  await setImageSourceEnabled(admin.ctx, MIRROR_ID, false);
  expect(urls(db, box)).toEqual([]); expect(imagePath(db, box, 'small')).toBeNull();
  await setImageSourceEnabled(admin.ctx, MIRROR_ID, true); rt.config.imageMirror = null;
  expect(urls(db, box)).toEqual([]);
});

test('TCGCSV: an existing ID before the name; unique name in the set; ambiguous gives no image; no set means name in the game; English only', async () => {
  const { db, box, booster, tin, deck, german, rt } = await setup();
  rt.config.imageMirror = null;
  expect(urls(db, box)).toEqual([`${CDN}555_200w.jpg`]);
  expect(urls(db, booster)).toEqual([`${CDN}557_200w.jpg`]);
  expect(urls(db, tin)).toEqual([]);
  expect(urls(db, deck)).toEqual([`${CDN}561_200w.jpg`]);
  expect(urls(db, german)).toEqual([]);
});

test('mirror: only with URL and token, asked by Packbinder ID with the bearer token', async () => {
  const { tin, admin, server, rt } = await setup();
  const call = () => catalogGet(imageGet(`/api/images/catalog/${tin.id}/small`, admin.cookie), { params: Promise.resolve({ itemId: tin.id, size: 'small' }) });
  const res = await call();
  expect(res.status).toBe(200);
  expect(server.requests).toEqual([expect.objectContaining({ path: `/mirror/${tin.id}/small.webp`, authorization: 'Bearer synthetic-mirror-token' })]);
  rt.config.imageMirror = null;
  expect((await call()).status).toBe(404);
  expect(server.requests).toHaveLength(1);
});

test('product cache: only products with an image, fresh groups skipped, nothing without images on or with the source off; budget counts', async () => {
  const { db, admin } = await setup();
  const game = gameModules().find(g => g.manifest.id === 'demo-game')!;
  const calls: string[] = [];
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = String(input); calls.push(url);
    if (url.endsWith('/71/groups')) return Response.json({ success: true, errors: [], results: [{ groupId: 1, name: 'Demo Set', abbreviation: 'DS' }, { groupId: 2, name: 'Second', abbreviation: null }] });
    const group = url.match(/\/71\/(\d+)\/products$/)?.[1];
    if (group) return Response.json({ success: true, errors: [], results: [{ productId: Number(group) * 100, name: `Synthetic Product ${group}`, imageUrl: `${CDN}${Number(group) * 100}_200w.jpg` }, { productId: Number(group) * 100 + 1, name: 'No image', imageUrl: null }] });
    return new Response(null, { status: 404 });
  }) as typeof fetch;
  const run = () => refreshProductImages(db, game, { signal: new AbortController().signal, version: 'test', fetchImpl });
  expect(await run()).toEqual({ tcgcsv: { status: 'ok', groups: 2, products: 2 } });
  expect(calls.map(u => new URL(u).pathname)).toEqual(['/tcgplayer/71/groups', '/tcgplayer/71/1/products', '/tcgplayer/71/2/products']);
  expect(db.select().from(sourceProduct).where(eq(sourceProduct.groupId, '1')).all()).toEqual([expect.objectContaining({ externalId: '100', nameKey: 'synthetic product 1', groupName: 'Demo Set', groupCode: 'DS' })]);
  expect(await run()).toEqual({ tcgcsv: { status: 'ok', groups: 0, products: 0 } });
  expect(calls).toHaveLength(4);
  const budget = JSON.parse(db.$client.prepare("SELECT value FROM instance_meta WHERE key = 'source:tcgcsv:requests'").pluck().get() as string) as Record<string, number>;
  expect(Object.values(budget).reduce((a, b) => a + b, 0)).toBe(4);
  await setSourceEnabled(admin.ctx, 'tcgcsv', false); expect(await run()).toEqual({});
  await setSourceEnabled(admin.ctx, 'tcgcsv', true); await setImagesEnabled(admin.ctx, false); expect(await run()).toEqual({});
  expect(calls).toHaveLength(4);
});

test('shared photo: only after another account confirms, fixed version, survives the owner; admin removes it', async () => {
  const { db, rt, tin, admin, other, dir } = await setup();
  rt.config.imageMirror = null;
  await setConfirmationSettings(admin.ctx, { confirmMinAgeDays: 0, confirmMinEntries: 0 });
  const entryOf = async (account: ImageAccount) => (await addEntry(account.ctx, { itemId: tin.id, quantity: 1, language: 'en', condition: 'sealed' }) as { entry: { id: string } }).entry.id;
  const mine = await entryOf(other); await entryOf(admin);
  await savePhoto(other.ctx, mine, TINY_WEBP);
  await expect(requestPhotoRelease(other.ctx, mine, false)).rejects.toMatchObject({ body: { code: 'RIGHTS_REQUIRED' } });
  // Spec Bestellt §2: Ein bestellter Posten ist noch nicht da, sein Foto wird nicht freigegeben.
  db.$client.prepare("UPDATE collection_entry SET status = 'ordered', status_at = '2026-10-20' WHERE id = ?").run(mine);
  await expect(requestPhotoRelease(other.ctx, mine, true)).rejects.toMatchObject({ body: { code: 'ENTRY_NOT_ACTIVE' } });
  db.$client.prepare("UPDATE collection_entry SET status = 'active', status_at = NULL WHERE id = ?").run(mine);
  await requestPhotoRelease(other.ctx, mine, true);
  const [release] = await listPhotoReleases(admin.ctx);
  expect(release).toEqual(expect.objectContaining({ itemId: tin.id })); expect(JSON.stringify(release)).not.toContain(other.ctx.userId);
  expect((await releaseGet(imageGet(`/api/images/release/${release.id}`, admin.cookie), { params: Promise.resolve({ id: release.id }) })).status).toBe(200);
  expect(imagePath(db, tin, 'small')).toBeNull();
  await expect(confirmPhotoRelease(other.ctx, release.id)).rejects.toMatchObject({ body: { code: 'NOT_ELIGIBLE' } });
  await confirmPhotoRelease(admin.ctx, release.id);
  const image = async () => Buffer.from(await (await catalogGet(imageGet(`/api/images/catalog/${tin.id}/large`, admin.cookie), { params: Promise.resolve({ itemId: tin.id, size: 'large' }) })).arrayBuffer());
  expect(await image()).toEqual(TINY_WEBP);
  // Tausch ohne neue Bestätigung ändert die Kopie nicht; Konto löschen behält sie.
  await savePhoto(other.ctx, mine, webp([IMAGE_CHUNK, ['ICCP', Buffer.from('xy')]]));
  expect(await image()).toEqual(TINY_WEBP);
  await deleteAccount(other.ctx);
  expect(await image()).toEqual(TINY_WEBP);
  expect(await readdir(join(dir, 'images', 'shared', tin.id))).toHaveLength(1);
  await expect(removeSharedPhoto(other.ctx, tin.id)).rejects.toBeTruthy();
  await removeSharedPhoto(admin.ctx, tin.id);
  expect(imagePath(db, tin, 'small')).toBeNull();
  expect(await readdir(join(dir, 'images', 'shared', tin.id))).toEqual([]);
});

// Nachbesserung #76 (5): die Set-Bedingung gilt in SQL, nicht erst nach einer Vorauswahl von 20 Zeilen.
test('a second product of the same set beyond the first 20 name matches keeps the match ambiguous', async () => {
  const { db, booster } = await setup(); const cdn = (ref: string) => `${CDN}${ref}_200w.jpg`;
  expect(urls(db, booster)).toContain(cdn('557'));
  for (let n = 0; n < 18; n++) db.insert(sourceProduct).values({ source: 'tcgcsv', gameId: 'demo-game', externalId: `9${n}`, imageRef: `9${n}`, nameKey: 'synthetic booster', groupId: 'Elsewhere', groupName: 'Elsewhere', groupCode: null, fetchedAt: 'now' }).run();
  db.insert(sourceProduct).values({ source: 'tcgcsv', gameId: 'demo-game', externalId: '999', imageRef: '999', nameKey: 'synthetic booster', groupId: 'Demo Set', groupName: 'Demo Set', groupCode: null, fetchedAt: 'now' }).run();
  expect(urls(db, booster).filter(u => u.startsWith(CDN))).toEqual([]);
});

// Zweite Nachbesserung #76 (7): Bei Sealed nennt die Fußzeile immer alle eingeschalteten Stufen, die liefern könnten, auch nach
// einem Wechsel auf den Spiegel; mit freigegebenem Foto zusätzlich die Fotos der Nutzer.
test('the footer of a sealed item names every enabled stage that could deliver, before and after a fallback', async () => {
  const { db, box, admin } = await setup();
  const real = download.downloadImage;
  vi.spyOn(download, 'downloadImage').mockImplementation(async (url, opts) => {
    if (url.startsWith(CDN)) throw new download.ImageDownloadError('HTTP', 404);
    return real(url, opts);
  });
  expect(catalogImagePaths(db, [{ id: box.id }], 'small').sources).toEqual(['tcgcsv', MIRROR_ID]);
  const res = await catalogGet(imageGet(`/api/images/catalog/${box.id}/small`, admin.cookie), { params: Promise.resolve({ itemId: box.id, size: 'small' }) });
  expect(res.status).toBe(200); expect(res.headers.get('x-image-source')).toBe(MIRROR_ID);
  expect(catalogImagePaths(db, [{ id: box.id }], 'small').sources).toEqual(['tcgcsv', MIRROR_ID]);
  vi.restoreAllMocks();
  // Fehlt die Datei des freigegebenen Fotos, liefern die übrigen Stufen; genannt werden alle drei.
  db.insert(catalogSharedPhoto).values({ itemId: box.id, hash: 'x'.repeat(64), file: `shared/${box.id}/${'x'.repeat(64)}.webp`, confirmedAt: 'now' }).run();
  const { sources } = catalogImagePaths(db, [{ id: box.id }], 'small');
  expect(sources).toEqual([SHARED_PHOTOS, 'tcgcsv', MIRROR_ID]);
  expect(imageAttributions(sources, 'de')).toEqual(['Bilder: Fotos der Nutzer', expect.stringContaining('TCGCSV'), 'Bilder: Bildspiegel']);
});

// #100: Ein Freigabe-Antrag legt eine Kopie an; er zählt gegen die Stundengrenze der Fotos, und bei wenig Platz entsteht keine.
test('a release request counts against the hourly photo limit and needs free space; refused requests copy nothing', async () => {
  const { rt, tin, other, dir } = await setup();
  const mine = (await addEntry(other.ctx, { itemId: tin.id, quantity: 1, language: 'en', condition: 'sealed' }) as { entry: { id: string } }).entry.id;
  vi.stubEnv('PHOTO_LIMIT_PER_HOUR', '1');
  await savePhoto(other.ctx, mine, TINY_WEBP);
  await expect(requestPhotoRelease(other.ctx, mine, true)).rejects.toMatchObject({ body: { code: 'RATE_LIMITED' } });
  vi.stubEnv('PHOTO_LIMIT_PER_HOUR', '5');
  rt.config.imageMinFreeMb = Number.MAX_SAFE_INTEGER;
  await expect(requestPhotoRelease(other.ctx, mine, true)).rejects.toMatchObject({ statusCode: 507, body: { code: 'LOW_SPACE' } });
  expect(await readdir(join(dir, 'images/shared')).catch(() => [])).toEqual([]);
});
