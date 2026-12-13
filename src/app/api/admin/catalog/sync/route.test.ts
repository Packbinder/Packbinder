import { signUpConfirmed as signUpServer } from '../../../../../../tests/helpers/auth';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cookieHeaders, startTestRuntime, TEST_PASSWORD, validBody } from '../../../../../../tests/helpers/auth';
import { useCleanup, useTmpDir } from '../../../../../../tests/helpers/tmp';
import { formScope } from '../../../../../core/auth/form-scope';
import { signInServer } from '../../../../../core/auth/policy';
import { runCatalogSyncNow } from '../../../../../core/catalog/admin';
import { SCOPE_HEADER } from '../../../../_lib/upload';
import { POST } from './route';

// Der Abgleich selbst ist in sync.test.ts mit gebautem Worker geprüft; hier zählt nur der Upload-Vertrag davor.
vi.mock('../../../../../core/catalog/admin', async original => ({ ...await original<object>(), runCatalogSyncNow: vi.fn() }));
const run = vi.mocked(runCatalogSyncNow);

const tmp = useTmpDir();
const cleanup = useCleanup();
const ORIGIN = 'http://localhost:3000';
beforeEach(() => { run.mockReset(); run.mockResolvedValue({ status: 'ok', result: { synthetic: true } } as never); });
afterEach(() => { vi.unstubAllEnvs(); });

async function setup() {
  await startTestRuntime({ dir: tmp(), env: { REGISTRATION_OPEN: 'true', CATALOG_UPDATE: 'false' }, cleanup });
  const accounts = [];
  for (const name of ['admin', 'user']) {
    const { user } = await signUpServer(validBody(`${name}@example.test`));
    const { headers } = await signInServer({ email: `${name}@example.test`, password: TEST_PASSWORD });
    const cookie = cookieHeaders(headers);
    cookie.set(SCOPE_HEADER, await formScope(user.id));
    accounts.push({ userId: user.id, cookie });
  }
  return { admin: accounts[0], user: accounts[1] };
}

type Init = { cookie?: Headers; origin?: string | null; type?: string | null; length?: string; scope?: string | null };
function syncRequest(body: BodyInit | null, init: Init = {}): Request {
  const headers = new Headers(init.cookie);
  if (init.scope === null) headers.delete(SCOPE_HEADER);
  else if (init.scope !== undefined) headers.set(SCOPE_HEADER, init.scope);
  if (init.origin !== null) headers.set('origin', init.origin ?? ORIGIN);
  if (init.type !== null) headers.set('content-type', init.type ?? 'application/json');
  if (init.length !== undefined) headers.set('content-length', init.length);
  return new Request(`${ORIGIN}/api/admin/catalog/sync`, { method: 'POST', headers, body, duplex: 'half' } as RequestInit);
}

/** Strom, der zählt, wie viel gelesen wurde; endlos. */
function countingStream(chunk = 1024) {
  const state = { pulled: 0 };
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) { state.pulled += chunk; controller.enqueue(new Uint8Array(chunk).fill(32)); },
  }, { highWaterMark: 0 });
  return { stream, state };
}

async function answer(res: Response) {
  return { status: res.status, body: await res.json() as unknown };
}

const GAME = JSON.stringify({ gameId: 'demo-game' });

test('admin with origin, scope and JSON: the sync runs for the game, result as before', async () => {
  const { admin } = await setup();
  expect(await answer(await POST(syncRequest(GAME, { cookie: admin.cookie })))).toEqual({ status: 200, body: { result: { synthetic: true } } });
  expect(run).toHaveBeenCalledWith({ userId: admin.userId, role: 'admin' }, 'demo-game');
});

test('outcomes keep their codes: running 409, stopping 503, DB_BUSY 503, SOURCE_FETCH 502', async () => {
  const { admin } = await setup();
  const cases = [
    [{ status: 'skipped', reason: 'running' }, 409, { reason: 'running' }],
    [{ status: 'skipped', reason: 'stopping' }, 503, { reason: 'stopping' }],
    [{ status: 'error', error: { code: 'DB_BUSY' } }, 503, { error: { code: 'DB_BUSY' } }],
    [{ status: 'error', error: { code: 'SOURCE_FETCH', sourceId: 'demo-source' } }, 502, { error: { code: 'SOURCE_FETCH', sourceId: 'demo-source' } }],
    [{ status: 'error', error: { code: 'OTHER', detail: 'x' } }, 500, { error: { code: 'OTHER' } }],
  ] as const;
  for (const [outcome, status, body] of cases) {
    run.mockResolvedValueOnce(outcome as never);
    expect(await answer(await POST(syncRequest(GAME, { cookie: admin.cookie })))).toEqual({ status, body });
  }
});

test('without a session: 401 before anything else, even with a foreign origin; nothing read', async () => {
  await setup();
  const { stream, state } = countingStream();
  expect(await answer(await POST(syncRequest(stream, { origin: 'https://evil.example' })))).toEqual({ status: 401, body: { error: { code: 'UNAUTHORIZED' } } });
  expect(state.pulled).toBe(0);
  expect(run).not.toHaveBeenCalled();
});

test('a user without admin role: 403 FORBIDDEN, nothing read', async () => {
  const { user } = await setup();
  const { stream, state } = countingStream();
  expect(await answer(await POST(syncRequest(stream, { cookie: user.cookie })))).toEqual({ status: 403, body: { error: { code: 'FORBIDDEN' } } });
  expect(state.pulled).toBe(0);
  expect(run).not.toHaveBeenCalled();
});

test('foreign or missing origin: 403 FORBIDDEN_ORIGIN, nothing read', async () => {
  const { admin } = await setup();
  for (const origin of ['https://evil.example', 'http://localhost:3001', null]) {
    const { stream, state } = countingStream();
    expect(await answer(await POST(syncRequest(stream, { cookie: admin.cookie, origin })))).toEqual({ status: 403, body: { error: { code: 'FORBIDDEN_ORIGIN' } } });
    expect(state.pulled).toBe(0);
  }
  expect(run).not.toHaveBeenCalled();
});

test('scope of another account, empty or missing: 409 ACCOUNT_CHANGED, nothing read', async () => {
  const { admin, user } = await setup();
  for (const scope of [await formScope(user.userId), '', null]) {
    const { stream, state } = countingStream();
    expect(await answer(await POST(syncRequest(stream, { cookie: admin.cookie, scope })))).toEqual({ status: 409, body: { error: { code: 'ACCOUNT_CHANGED' } } });
    expect(state.pulled).toBe(0);
  }
  expect(run).not.toHaveBeenCalled();
});

test('wrong content type: 415 BAD_REQUEST, nothing read', async () => {
  const { admin } = await setup();
  for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x', null]) {
    const { stream, state } = countingStream();
    expect(await answer(await POST(syncRequest(stream, { cookie: admin.cookie, type })))).toEqual({ status: 415, body: { error: { code: 'BAD_REQUEST' } } });
    expect(state.pulled).toBe(0);
  }
  expect(run).not.toHaveBeenCalled();
});

test('oversize per Content-Length or stream: 413 TOO_LARGE, reading stops at the limit', async () => {
  const { admin } = await setup();
  const declared = countingStream();
  expect(await answer(await POST(syncRequest(declared.stream, { cookie: admin.cookie, length: String(1024 * 1024) })))).toEqual({ status: 413, body: { error: { code: 'TOO_LARGE' } } });
  expect(declared.state.pulled).toBe(0);
  const streamed = countingStream();
  expect(await answer(await POST(syncRequest(streamed.stream, { cookie: admin.cookie })))).toEqual({ status: 413, body: { error: { code: 'TOO_LARGE' } } });
  expect(streamed.state.pulled).toBeLessThanOrEqual(8 * 1024);
  expect(run).not.toHaveBeenCalled();
});

test('invalid JSON or shape: 400 BAD_REQUEST, no sync', async () => {
  const { admin } = await setup();
  for (const body of ['not json', '{}', JSON.stringify({ gameId: '' }), JSON.stringify({ gameId: 'demo-game', extra: 1 })]) {
    expect(await answer(await POST(syncRequest(body, { cookie: admin.cookie })))).toEqual({ status: 400, body: { error: { code: 'BAD_REQUEST' } } });
  }
  expect(run).not.toHaveBeenCalled();
});
