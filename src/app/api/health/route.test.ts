import { signUpConfirmed as signUpServer } from '../../../../tests/helpers/auth';
import { resolve } from 'node:path';
import { expect, test } from 'vitest';
import { version } from '../../../../package.json';
import { fakeResend, mailEnv, cookieHeaders, TEST_PASSWORD, validBody } from '../../../../tests/helpers/auth';
import { useCleanup, useTmpDir } from '../../../../tests/helpers/tmp';
import { eq } from 'drizzle-orm';
import { closeDatabase } from '../../../core/db/client';
import { openPriceFileWrite, pricesDirFor } from '../../../core/db/prices/file';
import { signInServer } from '../../../core/auth/policy';
import { catalogGame } from '../../../core/db/schema/catalog';
import { markGlobalMigrated } from '../../../core/pricing/store/markers';
import { startRuntime, stopRuntime } from '../../../core/runtime';
import { GET as route } from './route';
import { instanceMeta } from '../../../core/db/schema/meta';

const tmp = useTmpDir();
const GET = (headers?: Headers) => route(new Request('http://localhost:3000/api/health', { headers }));
const cleanup = useCleanup();
async function start() {
  cleanup(stopRuntime);
  return startRuntime(mailEnv({ DATA_DIR: tmp(), MIGRATIONS_DIR: resolve('drizzle'), REGISTRATION_OPEN: 'true' }), { fetch: fakeResend().fetch });
}
// Erstes Konto wird Admin, das zweite normaler Nutzer.
async function signedIn(email: string) {
  await signUpServer(validBody(email));
  return cookieHeaders((await signInServer({ email, password: TEST_PASSWORD })).headers);
}
const admin = () => signedIn('admin@example.test');
test('without a session only status and db are answered', async () => {
  await start();
  const response = await GET();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: 'ok', db: 'ok' });
});
test('a signed-in user who is no admin gets the same short answer', async () => {
  await start();
  await admin();
  expect(await (await GET(await signedIn('user@example.test'))).json()).toEqual({ status: 'ok', db: 'ok' });
});
test('an admin session gets version, prices and images', async () => {
  await start();
  expect(await (await GET(await admin())).json()).toEqual({ status: 'ok', version, db: 'ok', prices: {}, pricesDegraded: false, images: 'off' });
});
test('forged address headers or a made-up cookie do not unlock the details', async () => {
  await start();
  await admin();
  const forged = new Headers({ host: '127.0.0.1', 'x-forwarded-for': '127.0.0.1', cookie: 'better-auth.session_token=erfunden' });
  expect(await (await GET(forged)).json()).toEqual({ status: 'ok', db: 'ok' });
});
test('price files are reported per enabled game; status stays ok while the main database is healthy', async () => {
  const runtime = await start(); const [first, second] = runtime.db.select().from(catalogGame).orderBy(catalogGame.id).all().map(g => g.id);
  runtime.db.update(catalogGame).set({ enabled: true }).where(eq(catalogGame.id, first)).run();
  runtime.db.update(catalogGame).set({ enabled: true }).where(eq(catalogGame.id, second)).run();
  markGlobalMigrated(runtime.db, new Date()); openPriceFileWrite(pricesDirFor(runtime.db), first).close();
  const response = await GET(await admin());
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ status: 'ok', db: 'ok', prices: { [first]: 'ok', [second]: 'missing' }, pricesDegraded: true });
});
test('closed database returns 503', async () => {
  const runtime = await start();
  await closeDatabase(runtime.db);
  const response = await GET();
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ status: 'error', db: 'error' });
});
test('missing runtime returns 503', async () => {
  const response = await GET();
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ status: 'error', db: 'error' });
});
// Security-Check TCG-5: Die ausführliche Antwort für Admins darf kein Zwischenspeicher behalten; darum jede Antwort `no-store`.
test('every answer is no-store: anonymous, admin and error', async () => {
  expect((await GET()).headers.get('cache-control')).toBe('no-store');
  await start();
  expect((await GET()).headers.get('cache-control')).toBe('no-store');
  expect((await GET(await admin())).headers.get('cache-control')).toBe('no-store');
});
// Spec Bilder B2: zu wenig Freiplatz stoppt Bilddownloads; Health nennt den Grund, solange Bilder an sind.
test('images report ok or low-space while switched on', async () => {
  const runtime = await start();
  runtime.db.insert(instanceMeta).values({ key: 'images:enabled', value: 'true' }).run();
  const session = await admin();
  expect(await (await GET(session)).json()).toMatchObject({ status: 'ok', images: 'ok' });
  runtime.config.imageMinFreeMb = Number.MAX_SAFE_INTEGER;
  expect(await (await GET(session)).json()).toMatchObject({ status: 'ok', images: 'low-space' });
});
