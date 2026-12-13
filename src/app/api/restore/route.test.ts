import { signUpConfirmed as signUpServer } from '../../../../tests/helpers/auth';
import { eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { cookieHeaders, startTestRuntime, TEST_PASSWORD, validBody } from '../../../../tests/helpers/auth';
import { useCleanup, useTmpDir } from '../../../../tests/helpers/tmp';
import { formScope } from '../../../core/auth/form-scope';
import { signInServer } from '../../../core/auth/policy';
import { addEntry, createFolder, listEntries, listFolders } from '../../../core/collection/commands';
import { createOwnProduct } from '../../../core/collection/products';
import { catalogGame } from '../../../core/db/schema/catalog';
import { exportCollection } from '../../../core/exchange/export';
import { SCOPE_HEADER } from '../../_lib/upload';
import { POST } from './route';

const tmp = useTmpDir();
const cleanup = useCleanup();
const ORIGIN = 'http://localhost:3000';
afterEach(() => { vi.unstubAllEnvs(); });

async function setup(env: Record<string, string> = {}) {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  const rt = await startTestRuntime({ dir: tmp(), env: { REGISTRATION_OPEN: 'true', ...env }, cleanup });
  rt.db.update(catalogGame).set({ enabled: true }).where(eq(catalogGame.id, 'demo-game')).run();
  const accounts = [];
  for (const name of ['a', 'b', 'c']) {
    const { user } = await signUpServer(validBody(`${name}@example.test`));
    const { headers } = await signInServer({ email: `${name}@example.test`, password: TEST_PASSWORD });
    // Sitzung und die Kontokennung der Seite, von der das Formular stammt.
    const cookie = cookieHeaders(headers);
    cookie.set(SCOPE_HEADER, await formScope(user.id));
    accounts.push({ ctx: { userId: user.id, role: user.role === 'admin' ? 'admin' as const : 'user' as const }, cookie });
  }
  return accounts;
}

type Init = { cookie?: Headers; origin?: string | null; type?: string | null; length?: string | null; scope?: string | null };
function restoreRequest(body: BodyInit | null, init: Init = {}): Request {
  const headers = new Headers(init.cookie);
  if (init.scope === null) headers.delete(SCOPE_HEADER);
  else if (init.scope !== undefined) headers.set(SCOPE_HEADER, init.scope);
  if (init.origin !== null) headers.set('origin', init.origin ?? ORIGIN);
  if (init.type !== null) headers.set('content-type', init.type ?? 'application/json');
  if (init.length != null) headers.set('content-length', init.length);
  return new Request(`${ORIGIN}/api/restore`, { method: 'POST', headers, body, duplex: 'half' } as RequestInit);
}

/** Strom, der zählt, wie viel gelesen wurde (ohne Vorauslesen); endlos, wenn `total` fehlt. */
function countingStream(chunk: number, total = Infinity) {
  const state = { pulled: 0 };
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (state.pulled >= total) { controller.close(); return; }
      state.pulled += chunk;
      controller.enqueue(new Uint8Array(chunk).fill(32));
    },
  }, { highWaterMark: 0 });
  return { stream, state };
}

async function failure(res: Response) {
  return { status: res.status, body: await res.json() as { ok: boolean; code?: string } };
}

test('restores the own export into an empty account; new IDs, the other account stays untouched', async () => {
  const [a, b] = await setup();
  await createFolder(b.ctx, 'Synthetic folder');
  const text = JSON.stringify(await exportCollection(b.ctx));
  const res = await POST(restoreRequest(text, { cookie: a.cookie }));
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true, data: { warnings: [] } });
  const [mine] = await listFolders(a.ctx);
  const [theirs] = await listFolders(b.ctx);
  expect(mine.name).toBe('Synthetic folder');
  expect(mine.id).not.toBe(theirs.id);
  expect(await listFolders(b.ctx)).toHaveLength(1);
  // Zweiter Versuch: der Marker bleibt.
  expect(await failure(await POST(restoreRequest(text, { cookie: a.cookie })))).toEqual({ status: 409, body: { ok: false, code: 'ALREADY_RESTORED' } });
});

test('without a session: 401 before anything else, even with a foreign origin', async () => {
  await setup();
  const { stream, state } = countingStream(1024);
  expect(await failure(await POST(restoreRequest(stream, { origin: 'https://evil.example' })))).toEqual({ status: 401, body: { ok: false, code: 'UNAUTHORIZED' } });
  expect(state.pulled).toBe(0);
});

test('foreign or missing origin: 403 FORBIDDEN_ORIGIN, nothing read', async () => {
  const [a] = await setup();
  for (const origin of ['https://evil.example', 'http://localhost:3001', null]) {
    const { stream, state } = countingStream(1024);
    expect(await failure(await POST(restoreRequest(stream, { cookie: a.cookie, origin })))).toEqual({ status: 403, body: { ok: false, code: 'FORBIDDEN_ORIGIN' } });
    expect(state.pulled).toBe(0);
  }
});

// Nachbesserung PR #39 mit #38: Eine Seite, die für ein anderes Konto gerendert wurde (anderer Tab, neue Anmeldung),
// spielt nie in das Konto dieser Sitzung ein.
test('a form of another account or without scope: 409 ACCOUNT_CHANGED, nothing read', async () => {
  const [a, b] = await setup();
  for (const scope of [await formScope(b.ctx.userId), '', null]) {
    const { stream, state } = countingStream(1024);
    expect(await failure(await POST(restoreRequest(stream, { cookie: a.cookie, scope })))).toEqual({ status: 409, body: { ok: false, code: 'ACCOUNT_CHANGED' } });
    expect(state.pulled).toBe(0);
  }
  expect(await listFolders(a.ctx)).toEqual([]);
});

test('wrong content type: 415 INVALID_EXPORT, nothing read', async () => {
  const [a] = await setup();
  for (const type of ['text/plain', 'multipart/form-data; boundary=x', 'application/jsonx', null]) {
    const { stream, state } = countingStream(1024);
    expect(await failure(await POST(restoreRequest(stream, { cookie: a.cookie, type })))).toEqual({ status: 415, body: { ok: false, code: 'INVALID_EXPORT' } });
    expect(state.pulled).toBe(0);
  }
  // Mit Zeichensatz ist der Typ gültig; der leere Inhalt ist dann kein Export.
  expect(await failure(await POST(restoreRequest('', { cookie: a.cookie, type: 'application/json; charset=utf-8' })))).toEqual({ status: 400, body: { ok: false, code: 'INVALID_EXPORT' } });
});

test('oversize per Content-Length (30 MB): 413 TOO_LARGE at once, the body is never read', async () => {
  const [a] = await setup();
  const { stream, state } = countingStream(64 * 1024);
  expect(await failure(await POST(restoreRequest(stream, { cookie: a.cookie, length: String(30 * 1024 * 1024) })))).toEqual({ status: 413, body: { ok: false, code: 'TOO_LARGE' } });
  expect(state.pulled).toBe(0);
});

test('oversize without Content-Length: reading stops at the limit with 413 TOO_LARGE', async () => {
  const [a] = await setup({ RESTORE_MAX_BYTES: String(256 * 1024) });
  const { stream, state } = countingStream(64 * 1024);
  expect(await failure(await POST(restoreRequest(stream, { cookie: a.cookie })))).toEqual({ status: 413, body: { ok: false, code: 'TOO_LARGE' } });
  // Höchstens ein Stück über der Grenze gelesen, nicht der ganze (endlose) Strom.
  expect(state.pulled).toBeLessThanOrEqual(256 * 1024 + 2 * 64 * 1024);
});

test('a lying Content-Length below the limit does not help: the stream limit still applies', async () => {
  const [a] = await setup({ RESTORE_MAX_BYTES: String(256 * 1024) });
  const { stream } = countingStream(64 * 1024, 1024 * 1024);
  expect(await failure(await POST(restoreRequest(stream, { cookie: a.cookie, length: '10' })))).toEqual({ status: 413, body: { ok: false, code: 'TOO_LARGE' } });
});

test('a non-JSON file: 400 INVALID_EXPORT, the account stays empty', async () => {
  const [a] = await setup();
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
  expect(await failure(await POST(restoreRequest(png, { cookie: a.cookie })))).toEqual({ status: 400, body: { ok: false, code: 'INVALID_EXPORT' } });
  expect(await failure(await POST(restoreRequest('{"format":"other"}', { cookie: a.cookie })))).toEqual({ status: 400, body: { ok: false, code: 'INVALID_EXPORT' } });
  expect(await listFolders(a.ctx)).toEqual([]);
});

test('foreign IDs in the content: another account\'s folder or product is NOT_FOUND, nothing written', async () => {
  const [a, b, c] = await setup();
  const foreignFolder = await createFolder(b.ctx, 'Foreign');
  const foreignProduct = (await createOwnProduct(b.ctx, { gameId: 'demo-game', kind: 'sealed', name: 'Foreign product', category: 'booster', languages: ['en'] })).ownProduct;
  const product = (await createOwnProduct(c.ctx, { gameId: 'demo-game', kind: 'sealed', name: 'Synthetic product', category: 'booster', languages: ['en'] })).ownProduct;
  await addEntry(c.ctx, { ownProductId: product.id, quantity: 1, language: 'en', condition: 'sealed' });
  const doc = await exportCollection(c.ctx);
  const [entry] = doc.entries;
  for (const patch of [{ folderId: foreignFolder.id }, { ownProductId: foreignProduct.id }]) {
    const tampered = { ...doc, entries: [{ ...entry, ...patch }] };
    expect(await failure(await POST(restoreRequest(JSON.stringify(tampered), { cookie: a.cookie })))).toEqual({ status: 404, body: { ok: false, code: 'NOT_FOUND' } });
  }
  expect(await listFolders(a.ctx)).toEqual([]);
  expect(await listEntries(a.ctx)).toEqual([]);
  expect((await listFolders(b.ctx)).map(f => f.id)).toEqual([foreignFolder.id]);
});

test('responses carry no text and no cache', async () => {
  const [a] = await setup();
  const res = await POST(restoreRequest('not json', { cookie: a.cookie }));
  expect(res.headers.get('cache-control')).toBe('no-store');
  expect(JSON.stringify(await res.json())).not.toMatch(/message|stack|Unexpected/);
});
