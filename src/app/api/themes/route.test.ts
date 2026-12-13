import { signUpConfirmed as signUpServer } from '../../../../tests/helpers/auth';
import { afterEach, expect, test, vi } from 'vitest';
import calm from '../../../../modules/themes/calm/theme.json';
import { cookieHeaders, startTestRuntime, TEST_PASSWORD, validBody } from '../../../../tests/helpers/auth';
import { useCleanup, useTmpDir } from '../../../../tests/helpers/tmp';
import { formScope } from '../../../core/auth/form-scope';
import { signInServer } from '../../../core/auth/policy';
import { THEME_FILE_MAX_BYTES } from '../../../core/themes/format';
import { listThemes, uploadTheme } from '../../../core/themes/themes';
import { SCOPE_HEADER } from '../../_lib/upload';
import { POST } from './route';
import { GET } from './[id]/route';

// Plan M5d, Upload-Vertrag: Negativtests je Handler; Spec §12 Punkt 10 über den Upload-Weg.
const tmp = useTmpDir();
const cleanup = useCleanup();
const ORIGIN = 'http://localhost:3000';
afterEach(() => { vi.unstubAllEnvs(); });

async function setup() {
  const rt = await startTestRuntime({ dir: tmp(), env: { REGISTRATION_OPEN: 'true' }, cleanup });
  const accounts = [];
  for (const name of ['a', 'b']) {
    const { user } = await signUpServer(validBody(`${name}@example.test`));
    const { headers } = await signInServer({ email: `${name}@example.test`, password: TEST_PASSWORD });
    const cookie = cookieHeaders(headers);
    cookie.set(SCOPE_HEADER, await formScope(user.id));
    accounts.push({ ctx: { userId: user.id, role: user.role === 'admin' ? 'admin' as const : 'user' as const }, cookie });
  }
  return { rt, accounts };
}
type Init = { cookie?: Headers; origin?: string | null; type?: string | null; length?: string | null; scope?: string | null };
function upload(body: BodyInit | null, init: Init = {}): Request {
  const headers = new Headers(init.cookie);
  if (init.scope === null) headers.delete(SCOPE_HEADER); else if (init.scope !== undefined) headers.set(SCOPE_HEADER, init.scope);
  if (init.origin !== null) headers.set('origin', init.origin ?? ORIGIN);
  if (init.type !== null) headers.set('content-type', init.type ?? 'application/json');
  if (init.length != null) headers.set('content-length', init.length);
  return new Request(`${ORIGIN}/api/themes`, { method: 'POST', headers, body, duplex: 'half' } as RequestInit);
}
const fetchFile = (id: string, cookie?: Headers) => GET(new Request(`${ORIGIN}/api/themes/${id}`, { headers: new Headers(cookie) }), { params: Promise.resolve({ id }) });
function countingStream(chunk: number) {
  const state = { pulled: 0 };
  const stream = new ReadableStream<Uint8Array>({ pull(controller) { state.pulled += chunk; controller.enqueue(new Uint8Array(chunk).fill(32)); } }, { highWaterMark: 0 });
  return { stream, state };
}
async function failure(res: Response) { return { status: res.status, body: await res.json() as { ok: boolean; code?: string } }; }
const shared = (patch: Record<string, unknown> = {}) => JSON.stringify({ ...calm, id: 'shared-theme', name: { de: 'Geteilt', en: 'Shared' }, ...patch });
const withLight = (value: string) => { const t = structuredClone(calm); (t.modes.light as Record<string, string>).background = value; return JSON.stringify(t); };

test('upload in A, download, upload again in B; B never gets A\'s file', async () => {
  const { accounts: [a, b] } = await setup();
  const res = await POST(upload(shared(), { cookie: a.cookie }));
  expect(res.status).toBe(200);
  const { data } = await res.json() as { data: { id: string; warnings: unknown[] } };
  expect(data.warnings).toEqual([]);
  const file = await fetchFile(data.id, a.cookie);
  expect(file.status).toBe(200);
  expect(file.headers.get('content-disposition')).toMatch(/^attachment; filename="packbinder-theme-\d{4}-\d{2}-\d{2}\.json"$/);
  const text = await file.text();
  expect(JSON.parse(text)).toMatchObject({ id: 'shared-theme', format: 1 });
  expect(await failure(await fetchFile(data.id, b.cookie))).toEqual({ status: 404, body: { ok: false, code: 'NOT_FOUND' } });
  expect(await failure(await fetchFile(data.id))).toEqual({ status: 401, body: { ok: false, code: 'UNAUTHORIZED' } });
  expect((await POST(upload(text, { cookie: b.cookie }))).status).toBe(200);
  expect((await listThemes(b.ctx)).own).toHaveLength(1);
  expect((await listThemes(a.ctx)).own.map(t => t.id)).toEqual([data.id]);
});
test.each([
  ['url()', withLight('url(https://example.test/x)')],
  ['css after a colour', withLight('#ffffff;}body{background:red')],
  ['closing style tag', withLight('</style><script>x</script>')],
  ['expression', withLight('calc(1px)')],
  ['unknown token', shared({ modes: { ...calm.modes, light: { ...calm.modes.light, glow: '#000000' } } })],
  ['plain CSS', 'body { background: red }'],
])('rejects %s with THEME_INVALID and stores nothing', async (_label, body) => {
  const { accounts: [a] } = await setup();
  expect(await failure(await POST(upload(body, { cookie: a.cookie })))).toEqual({ status: 400, body: { ok: false, code: 'THEME_INVALID' } });
  expect((await listThemes(a.ctx)).own).toEqual([]);
});
test('without a session: 401 before anything else, nothing read', async () => {
  await setup();
  const { stream, state } = countingStream(1024);
  expect(await failure(await POST(upload(stream, { origin: 'https://evil.example' })))).toEqual({ status: 401, body: { ok: false, code: 'UNAUTHORIZED' } });
  expect(state.pulled).toBe(0);
});
test('foreign origin, foreign scope, wrong type: rejected before reading', async () => {
  const { accounts: [a, b] } = await setup();
  const cases: [Init, { status: number; code: string }][] = [
    [{ origin: 'https://evil.example' }, { status: 403, code: 'FORBIDDEN_ORIGIN' }],
    [{ origin: null }, { status: 403, code: 'FORBIDDEN_ORIGIN' }],
    [{ scope: await formScope(b.ctx.userId) }, { status: 409, code: 'ACCOUNT_CHANGED' }],
    [{ scope: null }, { status: 409, code: 'ACCOUNT_CHANGED' }],
    [{ type: 'text/css' }, { status: 415, code: 'THEME_INVALID' }],
    [{ type: 'multipart/form-data; boundary=x' }, { status: 415, code: 'THEME_INVALID' }],
  ];
  for (const [init, expected] of cases) {
    const { stream, state } = countingStream(1024);
    expect(await failure(await POST(upload(stream, { cookie: a.cookie, ...init })))).toEqual({ status: expected.status, body: { ok: false, code: expected.code } });
    expect(state.pulled).toBe(0);
  }
});
test('oversize per Content-Length: 413 at once; without Content-Length the stream stops at 16 KiB', async () => {
  const { accounts: [a] } = await setup();
  const first = countingStream(4096);
  expect(await failure(await POST(upload(first.stream, { cookie: a.cookie, length: String(THEME_FILE_MAX_BYTES + 1) })))).toEqual({ status: 413, body: { ok: false, code: 'TOO_LARGE' } });
  expect(first.state.pulled).toBe(0);
  const second = countingStream(4096);
  expect(await failure(await POST(upload(second.stream, { cookie: a.cookie })))).toEqual({ status: 413, body: { ok: false, code: 'TOO_LARGE' } });
  expect(second.state.pulled).toBeLessThanOrEqual(THEME_FILE_MAX_BYTES + 2 * 4096);
  expect((await listThemes(a.ctx)).own).toEqual([]);
});
test('the eleventh own theme is THEME_LIMIT; a low-contrast file is saved with warnings', async () => {
  const { accounts: [a, b] } = await setup();
  for (let i = 0; i < 10; i++) await uploadTheme(a.ctx, new TextEncoder().encode(shared()));
  expect(await failure(await POST(upload(shared(), { cookie: a.cookie })))).toEqual({ status: 409, body: { ok: false, code: 'THEME_LIMIT' } });
  const low = structuredClone(calm); low.modes.dark.foreground = low.modes.dark.background;
  const res = await POST(upload(JSON.stringify(low), { cookie: b.cookie }));
  const body = await res.json() as { ok: boolean; data: { warnings: { mode: string }[] } };
  expect(body.ok).toBe(true);
  expect(body.data.warnings).toContainEqual(expect.objectContaining({ mode: 'dark', foreground: 'foreground', background: 'background' }));
});
test('a download of a foreign or unknown id says nothing about the owner', async () => {
  const { accounts: [a] } = await setup();
  const res = await fetchFile('../../etc/passwd', a.cookie);
  expect(res.status).toBe(404);
  expect(res.headers.get('cache-control')).toBe('no-store');
  expect(JSON.stringify(await res.json())).not.toMatch(/message|stack/);
});
