import { createHash } from 'node:crypto';
import { readdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { imageGet, imageRuntime, type ImageAccount } from '../../../tests/helpers/images';
import { TINY_WEBP } from '../../../tests/helpers/image-server';
import { scaled } from '../../../tests/helpers/time';
import { IMAGE_CHUNK, WITH_EXIF, WITH_XMP_FLAG, webp, zip } from '../../../tests/helpers/photos';
import { SCOPE_HEADER } from '../../app/_lib/scope-header';
import { GET as photoGet, POST as photoPost } from '../../app/api/photos/[entryId]/route';
import { GET as zipGet } from '../../app/api/photos.zip/route';
import { POST as restorePost } from '../../app/api/restore/photos/route';
import { formScope } from '../auth/form-scope';
import { deleteAccount } from '../auth/account';
import { exportCollection } from '../exchange/export';
import { restoreCollection } from '../exchange/restore';
import { discardPhotoRestore, pendingPhotoRestore, PHOTO_UPLOAD_DEADLINE_MS, PHOTO_ZIP_LIMITS, restorePhotos, takePhotoUpload } from '../exchange/photos';
import { readZip } from '../exchange/zip';
import * as imageStore from '../images/store';
import { userPhotoRel } from '../images/store';
import { webpProblem } from '../images/webp';
import { addEntry, deleteEntry } from './commands';
import { deletePhoto, PHOTO_LIMITS, photoFile, photoPaths, savePhoto } from './photos';
import * as photoRepo from './repo/photos';

const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
const ORIGIN = 'http://localhost:3000';
// Wartet in echter Zeit, höchstens `scaled(ms)` (TCG-40): Eine feste Zahl von Runden reichte auf dem belasteten CI-Runner nicht für die echten
// Schritte vor dem Upload (Sitzung, DB, mkdir). `setImmediate` und `performance.now` bleiben auch unter `vi.useFakeTimers` echt.
async function until(done: () => boolean | Promise<boolean>, ms = 10_000): Promise<void> {
  const end = performance.now() + scaled(ms);
  while (!(await done()) && performance.now() < end) await new Promise(r => setImmediate(r));
}
async function upload(account: ImageAccount, entryId: string, body: Uint8Array, type = 'image/webp') {
  const headers = new Headers(account.cookie); headers.set('origin', ORIGIN); headers.set('content-type', type); headers.set(SCOPE_HEADER, await formScope(account.ctx.userId));
  return photoPost(new Request(`${ORIGIN}/api/photos/${entryId}`, { method: 'POST', headers, body, duplex: 'half' } as RequestInit), { params: Promise.resolve({ entryId }) });
}
const fetchPhoto = (account: ImageAccount | null, entryId: string) => photoGet(imageGet(`/api/photos/${entryId}`, account?.cookie), { params: Promise.resolve({ entryId }) });
async function setup(env: Record<string, string> = {}) {
  const dir = tmp(); const s = await imageRuntime({ dir, cleanup, env });
  const entry = async (account: ImageAccount, n = 0) => (await addEntry(account.ctx, { itemId: s.items[n].id, quantity: 1, language: 'en', variant: 'plain', condition: 'NM' }) as { entry: { id: string } }).entry.id;
  return { ...s, dir, entry };
}

test('the server accepts only WebP without EXIF or XMP', () => {
  expect(webpProblem(TINY_WEBP)).toBeNull();
  expect(webpProblem(webp())).toBeNull();
  expect(webpProblem(WITH_EXIF)).toBe('PHOTO_METADATA');
  expect(webpProblem(WITH_XMP_FLAG)).toBe('PHOTO_METADATA');
  expect(webpProblem(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]))).toBe('INVALID_PHOTO');
  expect(webpProblem(webp([]))).toBe('INVALID_PHOTO');
  expect(webpProblem(TINY_WEBP.subarray(0, 30))).toBe('INVALID_PHOTO');
});

test('upload, owner-only delivery, replacement, removal; foreign entries and EXIF are rejected', async () => {
  const { admin: a, other: b, entry, dir } = await setup();
  const mine = await entry(a); const theirs = await entry(b);
  const res = await upload(a, mine, TINY_WEBP);
  expect(res.status).toBe(200);
  expect((await stat(join(dir, 'images', userPhotoRel(a.ctx.userId, mine, createHash('sha256').update(TINY_WEBP).digest('hex'))))).size).toBe(TINY_WEBP.length);
  const own = await fetchPhoto(a, mine);
  expect(own.status).toBe(200); expect(own.headers.get('content-type')).toBe('image/webp'); expect(own.headers.get('cache-control')).toBe('private, no-cache');
  expect((await fetchPhoto(b, mine)).status).toBe(404);
  expect((await fetchPhoto(null, mine)).status).toBeGreaterThanOrEqual(400);
  expect(await (await upload(a, mine, WITH_EXIF)).json()).toMatchObject({ ok: false, code: 'PHOTO_METADATA' });
  expect(await (await upload(a, theirs, TINY_WEBP)).json()).toMatchObject({ ok: false, code: 'NOT_FOUND' });
  expect(await (await upload(a, mine, TINY_WEBP, 'image/jpeg')).json()).toMatchObject({ ok: false, code: 'INVALID_PHOTO' });
  expect(await (await upload(a, mine, Buffer.concat([TINY_WEBP, Buffer.alloc(1_600_000)]))).json()).toMatchObject({ ok: false, code: 'TOO_LARGE' });
  expect((await fetchPhoto(b, theirs)).status).toBe(404);
  expect(photoPaths(a.ctx, [mine, theirs]).has(theirs)).toBe(false);
  await expect(deletePhoto(b.ctx, mine)).rejects.toMatchObject({ body: { code: 'NOT_FOUND' } });
  await deletePhoto(a.ctx, mine);
  expect((await fetchPhoto(a, mine)).status).toBe(404);
  expect(await readdir(join(dir, 'images', 'user', a.ctx.userId))).toEqual([]);
});

test('hourly and per-account limits', async () => {
  vi.stubEnv('PHOTO_LIMIT_PER_HOUR', '2');
  const { admin: a, entry } = await setup();
  const ids = [await entry(a, 0), await entry(a, 1), await entry(a, 2)];
  await savePhoto(a.ctx, ids[0], TINY_WEBP); await savePhoto(a.ctx, ids[1], TINY_WEBP);
  await expect(savePhoto(a.ctx, ids[2], TINY_WEBP)).rejects.toMatchObject({ body: { code: 'RATE_LIMITED' } });
  // Je Konto höchstens `perAccount` (2.000); ein Ersatz zählt nicht neu.
  const limit = PHOTO_LIMITS.perAccount; PHOTO_LIMITS.perAccount = 2; cleanup(() => { PHOTO_LIMITS.perAccount = limit; });
  vi.stubEnv('PHOTO_LIMIT_PER_HOUR', '100');
  await expect(savePhoto(a.ctx, ids[2], TINY_WEBP)).rejects.toMatchObject({ body: { code: 'PHOTO_LIMIT' } });
  await savePhoto(a.ctx, ids[0], webp());
});

test('deleting the entry or the account removes the files', async () => {
  const { admin: a, other: b, entry, dir } = await setup();
  const first = await entry(b, 0); const second = await entry(b, 1);
  await savePhoto(b.ctx, first, TINY_WEBP); await savePhoto(b.ctx, second, TINY_WEBP);
  await deleteEntry(b.ctx, first);
  expect(await readdir(join(dir, 'images', 'user', b.ctx.userId))).toEqual([`${second}.${createHash('sha256').update(TINY_WEBP).digest('hex')}.webp`]);
  await deleteAccount(b.ctx);
  await expect(readdir(join(dir, 'images', 'user', b.ctx.userId))).rejects.toMatchObject({ code: 'ENOENT' });
  void a;
});

test('export names the photo, the ZIP carries it; restore maps IDs, a second run takes only missing photos', async () => {
  const { admin: a, other: b, entry, dir } = await setup();
  const ids = [await entry(a, 0), await entry(a, 1)];
  await savePhoto(a.ctx, ids[0], TINY_WEBP); await savePhoto(a.ctx, ids[1], webp());
  const doc = await exportCollection(a.ctx);
  expect(doc.entries.filter(e => e.photo).map(e => e.id).sort()).toEqual([...ids].sort());
  const res = await zipGet(imageGet('/api/photos.zip', a.cookie));
  expect(res.headers.get('content-type')).toBe('application/zip');
  const archive = Buffer.from(await res.arrayBuffer());
  await restoreCollection(b.ctx, JSON.stringify(doc));
  expect(pendingPhotoRestore(b.ctx)).toBe(2);
  // Erster Lauf nur mit einem Foto, zweiter mit dem vollen ZIP: nur das fehlende kommt dazu.
  const one = join(dir, 'one.zip'); const all = join(dir, 'all.zip');
  await writeFile(one, zip([{ name: 'photos.json', data: Buffer.from(JSON.stringify({ format: 'packbinder-photos', version: 1, photos: [{ entryId: ids[0], file: `${ids[0]}.webp` }] })) }, { name: `${ids[0]}.webp`, data: TINY_WEBP, deflate: true }]));
  await writeFile(all, archive);
  expect(await restorePhotos(b.ctx, one)).toEqual({ restored: 1, skipped: 0, open: 1 });
  expect(await restorePhotos(b.ctx, all)).toEqual({ restored: 1, skipped: 1, open: 0 });
  expect(await restorePhotos(b.ctx, all)).toEqual({ restored: 0, skipped: 2, open: 0 });
  const restored = (await exportCollection(b.ctx)).entries.filter(e => e.photo);
  expect(restored).toHaveLength(2);
  expect(restored.every(e => !ids.includes(e.id))).toBe(true);
  expect(await readdir(join(dir, 'images', 'user', b.ctx.userId))).toHaveLength(2);
});

// Codeprüfung 02.11.2026 (medium): „kein Foto“ gilt erst unter der Kontosperre; ein Upload zwischen Prüfung und Schreiben gewinnt.
test('restore never overwrites a photo uploaded while it runs', async () => {
  const { other: b, entry, dir } = await setup();
  const id = await entry(b, 0);
  photoRepo.addRestoreMapping(b.ctx, [{ oldEntryId: 'old', newEntryId: id }]);
  const path = join(dir, 'race.zip');
  await writeFile(path, zip([{ name: 'photos.json', data: Buffer.from(JSON.stringify({ format: 'packbinder-photos', version: 1, photos: [{ entryId: 'old', file: 'old.webp' }] })) }, { name: 'old.webp', data: TINY_WEBP }]));
  const newer = webp([IMAGE_CHUNK, ['ICCP', Buffer.from('xy')]]);
  const original = photoRepo.photoRow; let upload: Promise<unknown> | undefined;
  vi.spyOn(photoRepo, 'photoRow').mockImplementation((ctx, entryId) => {
    const row = original(ctx, entryId);
    if (!upload && entryId === id && !row) upload = savePhoto(b.ctx, id, newer);
    return row;
  });
  await restorePhotos(b.ctx, path); await upload;
  expect(upload).toBeDefined();
  expect((await photoFile(b.ctx, id))!.bytes).toEqual(newer);
});

// Codeprüfung 02.11.2026 (medium): der größte erlaubte Fotobestand passt in die Grenze seines eigenen Wiederherstellens.
test('the restore limit takes the ZIP of a full photo inventory', async () => {
  const path = join(tmp(), 'full.zip');
  await writeFile(path, zip([{ name: 'photos.json', data: Buffer.from('{}'), declared: 512 * 1024 },
    ...Array.from({ length: PHOTO_LIMITS.perAccount }, (_, n) => ({ name: `p${n}.webp`, data: TINY_WEBP, declared: PHOTO_LIMITS.bytes }))]));
  const archive = await readZip(path, PHOTO_ZIP_LIMITS);
  expect(archive.names).toHaveLength(PHOTO_LIMITS.perAccount + 1);
  await archive.close();
});

test('photo ZIP checks: bomb, too many files, bad photo, missing manifest; discard drops the mapping', async () => {
  const { admin: a, other: b, entry, dir } = await setup();
  const id = await entry(a, 0); await savePhoto(a.ctx, id, TINY_WEBP);
  await restoreCollection(b.ctx, JSON.stringify(await exportCollection(a.ctx)));
  const manifest = Buffer.from(JSON.stringify({ format: 'packbinder-photos', version: 1, photos: [{ entryId: id, file: `${id}.webp` }] }));
  const cases: [string, Buffer][] = [
    ['ZIP_TOO_LARGE', zip([{ name: 'photos.json', data: manifest }, { name: `${id}.webp`, data: Buffer.alloc(20 * 1024 * 1024), deflate: true, declared: 100 }])],
    ['ZIP_TOO_MANY', zip(Array.from({ length: 2002 }, (_, n) => ({ name: `f${n}.webp`, data: Buffer.alloc(1) })))],
    ['PHOTO_METADATA', zip([{ name: 'photos.json', data: manifest }, { name: `${id}.webp`, data: WITH_EXIF }])],
    ['INVALID_PHOTOS', zip([{ name: `${id}.webp`, data: TINY_WEBP }])],
    ['ZIP_INVALID', Buffer.from('not a zip at all, definitely not')],
  ];
  for (const [code, data] of cases) {
    const path = join(dir, `${code}.zip`); await writeFile(path, data);
    await expect(restorePhotos(b.ctx, path)).rejects.toMatchObject({ body: { code } });
  }
  expect(pendingPhotoRestore(b.ctx)).toBe(1);
  discardPhotoRestore(b.ctx);
  expect(pendingPhotoRestore(b.ctx)).toBe(0);
});

test('the restore route streams the ZIP through the upload contract', async () => {
  const { admin: a, other: b, entry } = await setup();
  const id = await entry(a, 0); await savePhoto(a.ctx, id, TINY_WEBP);
  await restoreCollection(b.ctx, JSON.stringify(await exportCollection(a.ctx)));
  const body = Buffer.from(await (await zipGet(imageGet('/api/photos.zip', a.cookie))).arrayBuffer());
  const headers = new Headers(b.cookie); headers.set('origin', ORIGIN); headers.set('content-type', 'application/zip'); headers.set(SCOPE_HEADER, await formScope(b.ctx.userId));
  const res = await restorePost(new Request(`${ORIGIN}/api/restore/photos`, { method: 'POST', headers, body, duplex: 'half' } as RequestInit));
  expect(await res.json()).toEqual({ ok: true, data: { restored: 1, skipped: 0, open: 0 } });
  headers.set('origin', 'https://evil.example');
  expect((await restorePost(new Request(`${ORIGIN}/api/restore/photos`, { method: 'POST', headers, body, duplex: 'half' } as RequestInit))).status).toBe(403);
});

// Security-Check TCG-5: Ohne offenes Foto-Wiederherstellen nimmt die Route nichts an und schreibt keine Temp-Datei; die Byte-Grenze
// richtet sich nach den offenen Fotos. Liegengebliebene Upload-Dateien räumt der Start weg.
test('the restore route refuses an upload without an open photo restore and writes no temp file', async () => {
  const { other: b, dir } = await setup();
  const headers = new Headers(b.cookie); headers.set('origin', ORIGIN); headers.set('content-type', 'application/zip'); headers.set(SCOPE_HEADER, await formScope(b.ctx.userId));
  const res = await restorePost(new Request(`${ORIGIN}/api/restore/photos`, { method: 'POST', headers, body: new Uint8Array(1024), duplex: 'half' } as RequestInit));
  expect(res.status).toBe(409);
  expect(await res.json()).toMatchObject({ ok: false, code: 'CONFLICT' });
  expect(await readdir(join(dir, 'tmp')).catch(() => [])).toEqual([]);
});
// Gegenlesen PR #96: Die Grenze bleibt fest; ein vollständiges Archiv nach einer Teilübernahme muss weiter durchgehen.
test('after a partial restore the full archive goes through the route and adds the missing photo; the byte limit stays fixed', async () => {
  const { admin: a, other: b, entry, dir } = await setup();
  const ids = [await entry(a, 0), await entry(a, 1)];
  await savePhoto(a.ctx, ids[0], TINY_WEBP); await savePhoto(a.ctx, ids[1], webp());
  await restoreCollection(b.ctx, JSON.stringify(await exportCollection(a.ctx)));
  const one = join(dir, 'one.zip');
  await writeFile(one, zip([{ name: 'photos.json', data: Buffer.from(JSON.stringify({ format: 'packbinder-photos', version: 1, photos: [{ entryId: ids[0], file: `${ids[0]}.webp` }] })) }, { name: `${ids[0]}.webp`, data: TINY_WEBP, deflate: true }]));
  expect(await restorePhotos(b.ctx, one)).toEqual({ restored: 1, skipped: 0, open: 1 });
  const headers = new Headers(b.cookie); headers.set('origin', ORIGIN); headers.set('content-type', 'application/zip'); headers.set(SCOPE_HEADER, await formScope(b.ctx.userId));
  const post = (body: Uint8Array) => restorePost(new Request(`${ORIGIN}/api/restore/photos`, { method: 'POST', headers, body, duplex: 'half' } as RequestInit));
  // Mehr als ein offenes Foto plus Aufschlag, weit unter der festen Grenze: wird gelesen (kein ZIP), nicht als zu groß abgewiesen.
  const large = await post(new Uint8Array(PHOTO_LIMITS.bytes + 64 * 1024 * 1024 + 1));
  expect([large.status, (await large.json()).code]).toEqual([400, 'ZIP_INVALID']);
  const full = Buffer.from(await (await zipGet(imageGet('/api/photos.zip', a.cookie))).arrayBuffer());
  expect(await (await post(full)).json()).toEqual({ ok: true, data: { restored: 1, skipped: 1, open: 0 } });
});
test('a stalled upload ends with 408 and leaves no temp file', async () => {
  const { admin: a, other: b, entry, dir } = await setup();
  const id = await entry(a, 0); await savePhoto(a.ctx, id, TINY_WEBP);
  await restoreCollection(b.ctx, JSON.stringify(await exportCollection(a.ctx)));
  const headers = new Headers(b.cookie); headers.set('origin', ORIGIN); headers.set('content-type', 'application/zip'); headers.set(SCOPE_HEADER, await formScope(b.ctx.userId));
  const body = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(new Uint8Array(16)); } });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    let res: Response | undefined; void restorePost(new Request(`${ORIGIN}/api/restore/photos`, { method: 'POST', headers, body, duplex: 'half' } as RequestInit)).then(r => { res = r; });
    // Je Runde 10 s gefälschte Zeit; vor dem Stillstands-Timer verbraucht das nichts, die Frist gilt ab seinem Start.
    await until(async () => { await vi.advanceTimersByTimeAsync(10_000); return res !== undefined; });
    expect(res?.status).toBe(408);
  } finally { vi.useRealTimers(); }
  expect(await readdir(join(dir, 'tmp'))).toEqual([]);
});

// #100: Foto-ZIP-Uploads belegen Platz in DATA_DIR/tmp. Höchstens einer je Konto und zwei auf der Instanz, Platzprüfung vor und
// während des Schreibens, Gesamtfrist; eigene Fotos prüfen den Platz ebenso.
async function openRestore() {
  const s = await setup();
  const id = await s.entry(s.admin, 0); await savePhoto(s.admin.ctx, id, TINY_WEBP);
  await restoreCollection(s.other.ctx, JSON.stringify(await exportCollection(s.admin.ctx)));
  const headers = new Headers(s.other.cookie); headers.set('origin', ORIGIN); headers.set('content-type', 'application/zip'); headers.set(SCOPE_HEADER, await formScope(s.other.ctx.userId));
  const post = (body: BodyInit) => restorePost(new Request(`${ORIGIN}/api/restore/photos`, { method: 'POST', headers, body, duplex: 'half' } as RequestInit));
  return { ...s, post, tmpFiles: () => readdir(join(s.dir, 'tmp')).catch(() => []) };
}
test('a second photo ZIP upload of the same account ends with 429 and writes no temp file', async () => {
  const { post, tmpFiles } = await openRestore();
  let hold!: ReadableStreamDefaultController<Uint8Array>;
  const first = post(new ReadableStream<Uint8Array>({ start(controller) { hold = controller; controller.enqueue(new Uint8Array(16)); } }));
  await until(async () => (await tmpFiles()).length > 0);
  expect(await tmpFiles()).toHaveLength(1);
  const second = await post(new Uint8Array(1024));
  expect([second.status, (await second.json()).code]).toEqual([429, 'UPLOAD_BUSY']);
  expect(await tmpFiles()).toHaveLength(1);
  hold.close();
  expect((await first).status).toBe(400);
  expect(await tmpFiles()).toEqual([]);
  // Danach ist der Platz wieder frei.
  expect((await post(new Uint8Array(1024))).status).toBe(400);
});
test('at most two photo ZIP uploads run on the instance', () => {
  const a = takePhotoUpload('a'); const b = takePhotoUpload('b');
  expect(() => takePhotoUpload('c')).toThrow(expect.objectContaining({ statusCode: 429, body: expect.objectContaining({ code: 'UPLOAD_BUSY' }) }));
  expect(() => takePhotoUpload('a')).toThrow(expect.objectContaining({ body: expect.objectContaining({ code: 'UPLOAD_BUSY' }) }));
  a(); a();
  const c = takePhotoUpload('c'); b(); c();
});
test('low free space: 507 before writing, also when it runs low while writing; saving a photo is refused too', async () => {
  const { rt, post, tmpFiles, admin, entry } = await openRestore();
  const minFree = rt.config.imageMinFreeMb;
  rt.config.imageMinFreeMb = Number.MAX_SAFE_INTEGER;
  const before = await post(new Uint8Array(1024));
  expect([before.status, (await before.json()).code]).toEqual([507, 'LOW_SPACE']);
  expect(await tmpFiles()).toEqual([]);
  const id = await entry(admin, 1);
  await expect(savePhoto(admin.ctx, id, TINY_WEBP)).rejects.toMatchObject({ statusCode: 507, body: { code: 'LOW_SPACE' } });
  expect(await photoFile(admin.ctx, id)).toBeNull();
  rt.config.imageMinFreeMb = minFree;
  // Während des Schreibens: die erste Prüfung findet genug Platz, eine spätere nicht mehr.
  const free = vi.spyOn(imageStore, 'freeBytes').mockResolvedValueOnce(Number.MAX_SAFE_INTEGER).mockResolvedValue(0);
  const chunk = new Uint8Array(1024 * 1024); let sent = 0;
  const during = await post(new ReadableStream<Uint8Array>({ pull(controller) { if (sent++ < 40) controller.enqueue(chunk); else controller.close(); } }));
  expect([during.status, (await during.json()).code]).toEqual([507, 'LOW_SPACE']);
  expect(free.mock.calls.length).toBeGreaterThan(1);
  expect(sent).toBeLessThan(40);
  expect(await tmpFiles()).toEqual([]);
});
test('an upload that keeps trickling ends at the overall deadline with 408 and leaves no temp file', async () => {
  const { post, tmpFiles } = await openRestore();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  try {
    // Alle 20 s ein Byte: die Stillstandsfrist greift nie, die Gesamtfrist schon. Gemessen wird am Abbruch des Stroms.
    let cancelledAt: number | undefined;
    const body = new ReadableStream<Uint8Array>({
      pull: controller => new Promise(resolve => { setTimeout(() => { try { controller.enqueue(new Uint8Array(1)); } catch { /* nach dem Abbruch */ } resolve(); }, 20_000); }),
      cancel: () => { cancelledAt = Date.now(); },
    });
    let res: Response | undefined; void post(body).then(r => { res = r; });
    // Die Uhr steht, bis die Temp-Datei da ist: Die Frist beginnt nach den Prüfungen (Sitzung, DB, mkdir), die echte Zeit brauchen.
    // Liefe die gefälschte Uhr dabei weiter, hinge das Ergebnis an der Last des Rechners (TCG-35).
    await until(async () => res !== undefined || (await tmpFiles()).length > 0);
    expect(await tmpFiles()).toHaveLength(1);
    const started = Date.now();
    // Die Uhr springt nur zum nächsten anstehenden Timer: Während echter I/O (Schreiben, Aufräumen) steht keiner an, sie bleibt stehen.
    // Begrenzt über die gefälschte Zeit, nicht über die Runden: Leerrunden unter Last verbrauchen nichts.
    for (let i = 0; i < 1_000_000 && !res && Date.now() - started <= 2 * PHOTO_UPLOAD_DEADLINE_MS; i++) {
      await new Promise(r => setImmediate(r)); await vi.advanceTimersToNextTimerAsync();
    }
    expect(res?.status).toBe(408);
    // Ohne Gesamtfrist käme gar keine Antwort; abgebrochen wird nicht vor der Frist und höchstens einen Byte-Takt (20 s) danach: So weit
    // kann die Uhr springen, wenn der Takt-Timer während des letzten Schreibens ansteht.
    expect(cancelledAt).toBeDefined();
    expect(cancelledAt! - started).toBeGreaterThanOrEqual(PHOTO_UPLOAD_DEADLINE_MS);
    expect(cancelledAt! - started).toBeLessThanOrEqual(PHOTO_UPLOAD_DEADLINE_MS + 20_000);
  } finally { vi.useRealTimers(); }
  expect(await tmpFiles()).toEqual([]);
});
