import { createHash } from 'node:crypto';
import { readdir, readFile, stat, unlink, utimes, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { imageGet, imageRuntime } from '../../../tests/helpers/images';
import { TINY_WEBP } from '../../../tests/helpers/image-server';
import { IMAGE_CHUNK, webp } from '../../../tests/helpers/photos';
import { moduleFixture } from '../../../tests/helpers/catalog';
import { GET as catalogGet } from '../../app/api/images/catalog/[itemId]/[size]/route';
import { applyBatch, createApplyRun } from '../catalog/apply';
import { addEntry } from '../collection/commands';
import { confirmPhotoRelease, listPhotoReleases } from '../collection/confirm';
import { deletePhoto, photoFile, photoPaths, savePhoto, sweepPhotos } from '../collection/photos';
import { photoArchive, PHOTO_ZIP_LIMITS } from '../exchange/photos';
import { readZip } from '../exchange/zip';
import { catalogItem, catalogSharedPhoto } from '../db/schema/catalog';
import { photoRelease } from '../db/schema/collection';
import { setConfirmationSettings } from '../settings';
import { requestPhotoRelease, sweepSharedPhotos } from './shared';
import { setImagesEnabled } from './settings';
import { publishImage, userPhotoRel } from './store';

// Nachbesserung #76: Reihenfolge über Haken vor `open`, `unlink` und `readdir` steuern (Pause, ENOSPC), sonst echtes Dateisystem.
type Hook = null | ((path: string) => Promise<void> | void);
const hooks = vi.hoisted(() => ({ open: null as Hook, unlink: null as Hook, readdir: null as Hook }));
vi.mock('node:fs/promises', async importOriginal => {
  const real = await importOriginal<typeof import('node:fs/promises')>();
  const open = (async (...args: Parameters<typeof real.open>) => { await hooks.open?.(String(args[0])); return real.open(...args); }) as typeof real.open;
  const unlink = (async (path: Parameters<typeof real.unlink>[0]) => { await hooks.unlink?.(String(path)); return real.unlink(path); }) as typeof real.unlink;
  const readdir = (async (...args: Parameters<typeof real.readdir>) => { await hooks.readdir?.(String(args[0])); return real.readdir(...args); }) as typeof real.readdir;
  const fns = { open, unlink, readdir };
  return { ...real, ...fns, default: { ...real, ...fns } };
});
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => { hooks.open = null; hooks.unlink = null; hooks.readdir = null; vi.restoreAllMocks(); vi.unstubAllEnvs(); });
/** Der Gegenspieler läuft, während der Erste angehalten ist; wartet er auf eine Sperre, geht es nach 100 ms weiter. */
const settle = (work: Promise<unknown>) => Promise.race([work.then(() => {}, () => {}), delay(100)]);
/** Alle Dateien erscheinen älter als die Altersgrenze des Aufräumens; so prüft der Test die Sperre, nicht die Grenze. */
const later = () => { const now = Date.now.bind(Date); vi.spyOn(Date, 'now').mockImplementation(() => now() + 11 * 60_000); };
// Ein zweites, anderes Foto (`webp()` ohne Angabe sind dieselben Bytes wie `TINY_WEBP`).
const OTHER = webp([IMAGE_CHUNK, ['ICCP', Buffer.from('xy')]]);
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const userTemp = (path: string) => path.includes('/images/user/') && path.endsWith('.tmp');
const sharedTemp = (path: string) => path.includes('/images/shared/') && path.endsWith('.tmp');

async function setup() {
  const dir = tmp(); const s = await imageRuntime({ dir, cleanup, cards: 1 }); const db = s.rt.db;
  applyBatch(db, createApplyRun(moduleFixture, { now: new Date() }), [{ type: 'sealed', nameEn: 'Synthetic Tin', category: { source: 'cardmarket', value: 'Box' }, keys: [{ source: 'cardmarket', externalId: 's3' }], priceKeys: [],
    setKey: { source: 'demo-source', externalId: 'set' }, origin: { nameEn: 'cardmarket', keys: 'cardmarket', category: 'packbinder', priceKeys: 'packbinder', setKey: 'packbinder' } }]);
  const tin = db.select().from(catalogItem).where(and(eq(catalogItem.nameEn, 'Synthetic Tin'), eq(catalogItem.kind, 'sealed'))).get()!;
  await setImagesEnabled(s.admin.ctx, true); s.rt.config.imageMirror = null;
  await setConfirmationSettings(s.admin.ctx, { confirmMinAgeDays: 0, confirmMinEntries: 0 });
  const entryOf = async (ctx: typeof s.admin.ctx) => (await addEntry(ctx, { itemId: tin.id, quantity: 1, language: 'en', condition: 'sealed' }) as { entry: { id: string } }).entry.id;
  const mine = await entryOf(s.other.ctx); await entryOf(s.admin.ctx);
  /** Jede Datei unter `images/shared/`, auf die ein Antrag oder ein freigegebenes Foto zeigt, trägt genau die Bytes ihres Hashs. */
  async function consistent() {
    for (const row of [...db.select().from(photoRelease).all(), ...db.select().from(catalogSharedPhoto).all()]) {
      expect(sha(await readFile(join(dir, 'images', row.file)))).toBe(row.hash);
    }
  }
  const image = async () => Buffer.from(await (await catalogGet(imageGet(`/api/images/catalog/${tin.id}/large`, s.admin.cookie), { params: Promise.resolve({ itemId: tin.id, size: 'large' }) })).arrayBuffer());
  return { ...s, dir, db, tin, mine, consistent, image };
}

test('a failed replacement (ENOSPC) keeps the previous photo, its row and its file, also after the sweep', async () => {
  const { other, mine } = await setup();
  await savePhoto(other.ctx, mine, TINY_WEBP);
  hooks.open = path => { if (userTemp(path)) throw Object.assign(new Error('ENOSPC: no space left on device, open'), { code: 'ENOSPC' }); };
  await expect(savePhoto(other.ctx, mine, OTHER)).rejects.toMatchObject({ code: 'ENOSPC' });
  hooks.open = null;
  expect(photoPaths(other.ctx, [mine]).get(mine)).toContain(`v=${sha(TINY_WEBP).slice(0, 12)}`);
  expect((await photoFile(other.ctx, mine))?.bytes).toEqual(TINY_WEBP);
  await sweepPhotos(other.ctx);
  expect((await photoFile(other.ctx, mine))?.bytes).toEqual(TINY_WEBP);
});

test('a release requested while an upload is under way takes only a finished state', async () => {
  const s = await setup();
  await savePhoto(s.other.ctx, s.mine, TINY_WEBP);
  let request: Promise<unknown> | undefined;
  hooks.open = async path => {
    if (!userTemp(path) || request) return;
    request = requestPhotoRelease(s.other.ctx, s.mine, true); await settle(request);
  };
  await savePhoto(s.other.ctx, s.mine, OTHER); await request;
  await s.consistent();
  expect((await photoFile(s.other.ctx, s.mine))?.bytes).toEqual(OTHER);
});

test('overlapping releases never change a confirmed shared photo', async () => {
  const s = await setup();
  await savePhoto(s.other.ctx, s.mine, TINY_WEBP);
  let resume!: () => void; const gate = new Promise<void>(r => { resume = r; });
  let reached!: () => void; const paused = new Promise<void>(r => { reached = r; });
  let first: Promise<unknown> | undefined; let shared = 0;
  hooks.open = async path => {
    // Unter der Kontosperre kann kein zweiter Antrag an einem angehaltenen vorbei; die Pause endet darum spätestens nach 100 ms.
    if (sharedTemp(path) && shared++ === 0) { reached(); await settle(gate); return; }
    if (!userTemp(path) || first) return;
    // Erster Antrag mitten im Upload; er hält vor dem Schreiben seiner Kopie an (oder endet vorher).
    first = requestPhotoRelease(s.other.ctx, s.mine, true).catch(e => e);
    await Promise.race([paused, settle(first)]);
  };
  await savePhoto(s.other.ctx, s.mine, OTHER);
  await requestPhotoRelease(s.other.ctx, s.mine, true);
  const [release] = await listPhotoReleases(s.admin.ctx);
  await confirmPhotoRelease(s.admin.ctx, release.id);
  expect(await s.image()).toEqual(OTHER);
  resume(); await first;
  expect(await s.image()).toEqual(OTHER);
  await s.consistent();
});

test('publishImage never overwrites a valid file and replaces one whose content does not match its hash', async () => {
  const dir = tmp(); const rel = `shared/x/${sha(TINY_WEBP)}.webp`; const path = join(dir, 'images', rel);
  await publishImage(dir, rel, TINY_WEBP, sha(TINY_WEBP));
  const { ino } = await stat(path);
  await publishImage(dir, rel, TINY_WEBP, sha(TINY_WEBP));
  expect((await stat(path)).ino).toBe(ino);
  await writeFile(path, OTHER);
  await publishImage(dir, rel, TINY_WEBP, sha(TINY_WEBP));
  expect(await readFile(path)).toEqual(TINY_WEBP);
  await expect(publishImage(dir, rel, OTHER, sha(TINY_WEBP))).rejects.toThrow(/Hash/);
  expect((await readdir(join(dir, 'images', 'shared', 'x'))).filter(f => f.endsWith('.tmp'))).toEqual([]);
});

// Zweite Nachbesserung #76 (high 1): B schaltet um und hält vor dem Löschen von A an; ein erneuter Upload A läuft durch.
test('a late removal of the previous file never removes the photo that is current again', async () => {
  const { other, mine } = await setup();
  await savePhoto(other.ctx, mine, TINY_WEBP);
  const a = userPhotoRel(other.ctx.userId, mine, sha(TINY_WEBP)); let again: Promise<unknown> | undefined;
  hooks.unlink = async path => { if (!path.endsWith(a) || again) return; again = savePhoto(other.ctx, mine, TINY_WEBP); await settle(again); };
  await savePhoto(other.ctx, mine, OTHER); await again;
  expect((await photoFile(other.ctx, mine))?.bytes).toEqual(TINY_WEBP);
});

// Zweite Nachbesserung #76 (high 2): das Aufräumen merkt sich A und hält vor der Dateiliste an; Upload B läuft vollständig durch.
test('the sweep never removes a replacement that finished while it was running', async () => {
  const { other, mine } = await setup();
  await savePhoto(other.ctx, mine, TINY_WEBP); later(); let upload: Promise<unknown> | undefined;
  hooks.readdir = async path => { if (!path.includes(`/images/user/${other.ctx.userId}`) || upload) return; upload = savePhoto(other.ctx, mine, OTHER); await settle(upload); };
  await sweepPhotos(other.ctx); await upload;
  expect((await photoFile(other.ctx, mine))?.bytes).toEqual(OTHER);
});

test('the sweep removes stray files of an existing entry only after ten minutes, files of removed entries at once', async () => {
  const { other, mine, dir } = await setup();
  await savePhoto(other.ctx, mine, TINY_WEBP);
  const stray = join(dir, 'images', userPhotoRel(other.ctx.userId, mine, sha(OTHER))); await writeFile(stray, OTHER);
  const gone = join(dir, 'images', userPhotoRel(other.ctx.userId, 'removed-entry', sha(OTHER))); await writeFile(gone, OTHER);
  expect(await sweepPhotos(other.ctx)).toBe(1);
  await expect(stat(gone)).rejects.toMatchObject({ code: 'ENOENT' }); expect((await stat(stray)).isFile()).toBe(true);
  const old = new Date(Date.now() - 11 * 60_000); await utimes(stray, old, old);
  expect(await sweepPhotos(other.ctx)).toBe(1);
  await expect(stat(stray)).rejects.toMatchObject({ code: 'ENOENT' });
  expect((await photoFile(other.ctx, mine))?.bytes).toEqual(TINY_WEBP);
});

// Zweite Nachbesserung #76 (medium 3): Der Export hält seine Dateien, bis das ZIP fertig ist; ein fehlendes Foto bricht ab.
test('an export keeps every photo it names while it is replaced, and a missing file aborts it', async () => {
  const { other, mine, dir } = await setup();
  await savePhoto(other.ctx, mine, TINY_WEBP);
  const reader = photoArchive(other.ctx).getReader(); const chunks: Uint8Array[] = [(await reader.read()).value!];
  await savePhoto(other.ctx, mine, OTHER);
  for (let next = await reader.read(); !next.done; next = await reader.read()) chunks.push(next.value);
  const path = join(dir, 'export.zip'); await writeFile(path, Buffer.concat(chunks));
  const zip = await readZip(path, PHOTO_ZIP_LIMITS);
  try { expect(await zip.read(`${mine}.webp`)).toEqual(TINY_WEBP); } finally { await zip.close(); }
  // Nach dem Export ist der alte Stand eine verwaiste Datei, die das Aufräumen entfernt.
  later(); await sweepPhotos(other.ctx);
  expect(await readdir(join(dir, 'images', 'user', other.ctx.userId))).toEqual([`${mine}.${sha(OTHER)}.webp`]);
  const second = photoArchive(other.ctx).getReader(); await second.read();
  await unlink(join(dir, 'images', userPhotoRel(other.ctx.userId, mine, sha(OTHER))));
  await expect((async () => { while (!(await second.read()).done); })()).rejects.toThrow();
});

// Zweite Nachbesserung #76 (Aufräumen freigegebener Fotos): Der Antrag läuft durch, während das Aufräumen vor der Liste anhält.
test('the shared sweep never removes a copy whose release finished while it was running', async () => {
  const s = await setup();
  await savePhoto(s.other.ctx, s.mine, TINY_WEBP); later(); let request: Promise<unknown> | undefined;
  hooks.readdir = async path => { if (!path.includes('/images/shared') || request) return; request = requestPhotoRelease(s.other.ctx, s.mine, true); await settle(request); };
  await sweepSharedPhotos(); await request;
  expect(s.db.select().from(photoRelease).all()).toHaveLength(1);
  await s.consistent();
});

// Dritte Nachbesserung #76: Next.js lädt die Module für API-Routen und für SSR/Server Actions getrennt. Die Sperren gelten trotzdem
// prozessweit; die zweite Instanz entsteht hier über `vi.resetModules` und einen erneuten Import.
async function secondInstance() {
  vi.resetModules();
  return { photos: await import('../collection/photos'), exchange: await import('../exchange/photos') };
}

test('a delete paused before its unlink in one module instance keeps a re-upload from another instance (Ablauf 1)', async () => {
  const { other, mine } = await setup(); const api = await secondInstance();
  await savePhoto(other.ctx, mine, TINY_WEBP);
  const a = userPhotoRel(other.ctx.userId, mine, sha(TINY_WEBP)); let upload: Promise<unknown> | undefined;
  hooks.unlink = async path => { if (!path.endsWith(a) || upload) return; upload = api.photos.savePhoto(other.ctx, mine, TINY_WEBP); await settle(upload); };
  await deletePhoto(other.ctx, mine); await upload;
  expect((await photoFile(other.ctx, mine))?.bytes).toEqual(TINY_WEBP);
});

test('an export in one module instance holds its files against a delete from another instance (Ablauf 3)', async () => {
  const { other, mine } = await setup(); const api = await secondInstance();
  await savePhoto(other.ctx, mine, TINY_WEBP);
  const reader = api.exchange.photoArchive(other.ctx).getReader(); await reader.read();
  await deletePhoto(other.ctx, mine);
  await expect((async () => { while (!(await reader.read()).done); })()).resolves.toBeUndefined();
});
