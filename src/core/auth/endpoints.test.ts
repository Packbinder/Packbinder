import { signUpConfirmed as signUpServer } from '../../../tests/helpers/auth';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { GET, POST } from '../../app/api/auth/[...all]/route';
import { authRequest, cookieHeaders, setupCodeHeaders, startTestRuntime, TEST_PASSWORD, validBody } from '../../../tests/helpers/auth';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { AUTH_HTTP_ENDPOINTS, AUTH_DISABLED_PATHS } from './auth';


const tmp = useTmpDir();
const cleanup = useCleanup();

async function signedIn() {
  const rt = await startTestRuntime({ dir: tmp(), cleanup });
  const res = await POST(authRequest('/sign-up/email', { body: validBody('a@x.de'), headers: setupCodeHeaders() }));
  expect(res.status).toBe(200);
  return { rt, headers: cookieHeaders(res.headers) };
}

// #104: Better Auth bringt Endpunkte mit, die die App nicht benutzt; über HTTP erreichbar sind nur die der Erlaubt-Liste.
test('verify-password is not reachable over HTTP, even with a valid session', async () => {
  const { headers } = await signedIn();
  const res = await POST(authRequest('/verify-password', { body: { password: TEST_PASSWORD }, headers }));
  expect(res.status).toBe(404);
  // Auch nicht über doppelte oder abschließende Schrägstriche.
  expect((await POST(authRequest('//verify-password', { body: { password: TEST_PASSWORD }, headers }))).status).toBe(404);
  expect((await POST(authRequest('/verify-password/', { body: { password: TEST_PASSWORD }, headers }))).status).toBe(404);
});

test('every Better Auth endpoint outside the allow list answers 404 over HTTP, with a session', async () => {
  const { rt, headers } = await signedIn();
  for (const endpoint of Object.values(rt.auth.api) as { path?: string }[]) {
    const path = endpoint.path;
    if (!path || path in AUTH_HTTP_ENDPOINTS) continue;
    const concrete = path.replace(/:[a-z]+/gi, 'x');
    expect((await GET(authRequest(concrete, { headers }))).status, `GET ${path}`).toBe(404);
    expect((await POST(authRequest(concrete, { body: {}, headers }))).status, `POST ${path}`).toBe(404);
  }
  // Die Erlaubten bleiben erreichbar.
  expect((await GET(authRequest('/get-session', { headers }))).status).toBe(200);
});

// Gate: Ein Update von Better Auth darf keinen neuen Endpunkt still öffnen. Jeder Pfad steht entweder auf der Erlaubt-Liste oder ist abgeschaltet.
test('gate: every path of auth.api is either allowed or disabled', async () => {
  const rt = await startTestRuntime({ dir: tmp(), cleanup });
  const paths = (Object.values(rt.auth.api) as { path?: string }[]).map(e => e.path).filter((p): p is string => !!p);
  const unknown = paths.filter(p => !(p in AUTH_HTTP_ENDPOINTS) && !AUTH_DISABLED_PATHS.includes(p));
  expect(unknown).toEqual([]);
  expect(Object.keys(AUTH_HTTP_ENDPOINTS).filter(p => AUTH_DISABLED_PATHS.includes(p))).toEqual([]);
  expect(Object.keys(AUTH_HTTP_ENDPOINTS).filter(p => !paths.includes(p))).toEqual([]);
});

test('an image sent on sign-up or update is dropped', async () => {
  const rt = await startTestRuntime({ dir: tmp(), cleanup, env: { REGISTRATION_OPEN: 'true' } });
  const { user } = await signUpServer(validBody('img@x.de', { image: 'https://evil.example/x.png' }) as never);
  const image = () => (rt.db.$client.prepare('SELECT image FROM user WHERE id = ?').get(user.id) as { image: string | null }).image;
  expect(image()).toBeNull();
  const res = await POST(authRequest('/sign-in/email', { body: { email: 'img@x.de', password: TEST_PASSWORD } }));
  await rt.auth.api.updateUser({ body: { image: 'https://evil.example/y.png' } as never, headers: cookieHeaders(res.headers) });
  expect(image()).toBeNull();
});

 test('passkey plugin is installed with seven disabled HTTP endpoints', async () => {
  const { rt, headers } = await signedIn();
  const paths = Object.values(rt.auth.api).map(e => (e as {path?: string}).path).filter(p => p?.startsWith('/passkey/'));
  expect(paths).toHaveLength(7);
  for (const path of paths) {
    expect(AUTH_DISABLED_PATHS).toContain(path);
    expect((await GET(authRequest(path!, { headers }))).status).toBe(404);
    expect((await POST(authRequest(path!, { headers, body: {} }))).status).toBe(404);
  }
  expect(rt.db.$client.prepare("SELECT name FROM sqlite_master WHERE name = 'passkey'").get()).toBeDefined();
 });

test('a trailing slash in BASE_URL keeps the relying party origin unchanged', async () => {
  const rt = await startTestRuntime({ dir: tmp(), cleanup, env: { BASE_URL: 'http://localhost:3000/' } });
  const plugin = rt.auth.options.plugins?.find(p => p.id === 'passkey');
  expect(plugin).toMatchObject({ options: { rpID: 'localhost', origin: 'http://localhost:3000', authenticatorSelection: { residentKey: 'required', userVerification: 'required' } } });
});

test('email verification HTTP routes remain disabled even when mail is configured', () => {
  for (const path of ['/verify-email', '/send-verification-email']) {
    expect(AUTH_DISABLED_PATHS).toContain(path);
    expect(AUTH_HTTP_ENDPOINTS).not.toHaveProperty(path);
  }
});

// Spec Erster Start §2: Öffentlich registrieren genau zwei Wege, beide mit Einrichtungscode auf leerer Instanz. Jeder Aufruf von `signUpServer`
// in der App setzt `public: true`; die Route schickt `/sign-up/email` an `signUpRequest`, und der setzt `public: true` immer.
test('gate: every sign-up in the app takes the public way with the setup code', () => {
  const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []);
  const calls = files('src/app').flatMap(file => [...readFileSync(file, 'utf8').matchAll(/signUpServer\(([^;]*?)\);/gs)].map(m => ({ file, args: m[1] })));
  expect(calls.map(c => c.file)).toEqual(['src/app/_lib/auth-actions.ts']);
  for (const call of calls) expect(call.args, call.file).toMatch(/public: true/);
  expect(call('src/app/_lib/auth-actions.ts')).toMatch(/setupCode: text\(form, 'setupCode'\)/);
  expect(readFileSync('src/app/api/auth/[...all]/route.ts', 'utf8')).toContain("if (path === '/api/auth/sign-up/email') return signUpRequest(req);");
  const request = readFileSync('src/core/auth/policy.ts', 'utf8').split('export async function signUpRequest')[1];
  expect(request).toMatch(/^[^]*?const way: SignUpWay = \{ public: true, setupCode: req\.headers\.get\('x-setup-code'\) \};/);
  function call(file: string) { return calls.find(c => c.file === file)!.args; }
});
