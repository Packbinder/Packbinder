import { signUpConfirmed as signUpServer } from '../../../tests/helpers/auth';
import { afterEach, expect, test, vi } from 'vitest';
import { getIP } from 'better-auth/api';
import { HeadersAdapter } from 'next/dist/server/web/spec-extension/adapters/headers';
import { POST } from '../../app/api/auth/[...all]/route';
import { authRequest, cookieHeaders, startTestRuntime, TEST_PASSWORD, validBody } from '../../../tests/helpers/auth';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { changePasswordServer, signInServer } from './policy';
import { limitSignIn, newDeviceCookie, resetSignInLimit } from './sign-in-limit';

// Codeprüfung 02.11.2026 (high): Die Anmelde-Action umging Better Auths Drosselung, die nur im HTTP-Router greift.
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => { vi.useRealTimers(); resetSignInLimit(); });
const from = (ip: string) => new Headers({ 'x-forwarded-for': ip });
const WRONG = 'invalid-password';
async function setup() {
  const rt = await startTestRuntime({ dir: tmp(), cleanup, env: { REGISTRATION_OPEN: 'true' } });
  await signUpServer(validBody('rate@example.test')); await signUpServer(validBody('other@example.test'));
  (await rt.auth.$context).rateLimit.enabled = true;
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-02T10:00:00Z') });
  return rt;
}
const server = (email: string, password: string, ip: string) => signInServer({ email, password }, from(ip)).then(() => 200, (e: { statusCode?: number; body?: { code?: string } }) => e.body?.code ?? e.statusCode);
const http = async (email: string, password: string, ip: string) => {
  const res = await POST(authRequest('/sign-in/email', { body: { email, password }, headers: from(ip) }));
  return res.status === 429 ? ((await res.json()) as { code?: string }).code ?? 429 : res.status;
};

test('three failed attempts block the account on both ways, also the right password from another address', async () => {
  await setup();
  const codes = [];
  for (let i = 0; i < 3; i++) codes.push(await server('rate@example.test', WRONG, `192.0.2.${i + 1}`));
  expect(codes).toEqual(['INVALID_EMAIL_OR_PASSWORD', 'INVALID_EMAIL_OR_PASSWORD', 'INVALID_EMAIL_OR_PASSWORD']);
  expect(await server('rate@example.test', TEST_PASSWORD, '192.0.2.9')).toBe('SIGN_IN_LIMIT');
  expect(await http('RATE@example.test', TEST_PASSWORD, '192.0.2.10')).toBe('SIGN_IN_LIMIT');
  // Ein anderes Konto bleibt frei; nach dem Fenster gelingt die Anmeldung wieder.
  expect(await server('other@example.test', TEST_PASSWORD, '192.0.2.11')).toBe(200);
  vi.setSystemTime(new Date('2026-11-02T10:00:11Z'));
  expect(await server('rate@example.test', TEST_PASSWORD, '192.0.2.9')).toBe(200);
});

test('failed attempts from one address count across accounts and across both ways', async () => {
  await setup();
  expect(await http('nobody@example.test', WRONG, '198.51.100.7')).toBe(401);
  expect(await server('nobody2@example.test', WRONG, '198.51.100.7')).toBe('INVALID_EMAIL_OR_PASSWORD');
  expect(await server('other@example.test', WRONG, '198.51.100.7')).toBe('INVALID_EMAIL_OR_PASSWORD');
  expect(await server('rate@example.test', TEST_PASSWORD, '198.51.100.7')).toBe('SIGN_IN_LIMIT');
  expect(await server('rate@example.test', TEST_PASSWORD, '198.51.100.8')).toBe(200);
});

test('successful sign-ins do not count; without rate limiting nothing is blocked', async () => {
  const rt = await setup();
  for (let i = 0; i < 6; i++) expect(await server('rate@example.test', TEST_PASSWORD, '203.0.113.1')).toBe(200);
  (await rt.auth.$context).rateLimit.enabled = false;
  for (let i = 0; i < 5; i++) expect(await server('other@example.test', WRONG, '203.0.113.2')).toBe('INVALID_EMAIL_OR_PASSWORD');
});

// Gegenlesen PR #78 (high): gleichzeitige Versuche zählen vor dem Versuch, nicht danach.
test('simultaneous attempts cannot slip past the limit, the right password among them is refused', async () => {
  await setup();
  const results = await Promise.all([...Array.from({ length: 20 }, (_, i) => server('rate@example.test', WRONG, `192.0.2.${i + 1}`)),
    server('rate@example.test', TEST_PASSWORD, '192.0.2.99')]);
  expect(results.filter(r => r === 'INVALID_EMAIL_OR_PASSWORD')).toHaveLength(3);
  expect(results.filter(r => r === 'SIGN_IN_LIMIT')).toHaveLength(18);
  expect(results.at(-1)).toBe('SIGN_IN_LIMIT');
  expect(await server('rate@example.test', TEST_PASSWORD, '192.0.2.98')).toBe('SIGN_IN_LIMIT');
  // Ein Erfolg nimmt seinen reservierten Versuch zurück: nach drei gleichzeitigen richtigen Anmeldungen ist die Adresse wieder frei.
  vi.setSystemTime(new Date('2026-11-02T10:00:11Z'));
  const three = () => Promise.all(Array.from({ length: 3 }, () => server('other@example.test', TEST_PASSWORD, '203.0.113.9')));
  expect(await three()).toEqual([200, 200, 200]);
  expect(await three()).toEqual([200, 200, 200]);
});

// Gegenlesen PR #78 (medium): Formulardaten zählen je Konto wie JSON; andere Content-Types nimmt die Anmeldung nicht an
// (Better Auth erlaubt für /sign-in/email nur JSON und x-www-form-urlencoded).
test('form bodies count per account like JSON; other content types are refused', async () => {
  await setup();
  const post = (ip: string, body: BodyInit, type?: string) => {
    const headers = from(ip); headers.set('origin', 'http://localhost:3000'); if (type) headers.set('content-type', type);
    return POST(new Request('http://localhost:3000/api/auth/sign-in/email', { method: 'POST', headers, body }));
  };
  const form = async (email: string, password: string, ip: string) => {
    const res = await post(ip, new URLSearchParams({ email, password }).toString(), 'application/x-www-form-urlencoded');
    return res.status === 429 ? ((await res.json()) as { code?: string }).code : res.status;
  };
  expect(await form('rate@example.test', WRONG, '198.51.100.1')).toBe(401);
  expect(await form('RATE@example.test', WRONG, '198.51.100.2')).toBe(401);
  expect(await http('rate@example.test', WRONG, '198.51.100.3')).toBe(401);
  expect(await form('rate@example.test', TEST_PASSWORD, '198.51.100.4')).toBe('SIGN_IN_LIMIT');
  const multipart = new FormData(); multipart.set('email', 'other@example.test'); multipart.set('password', WRONG);
  expect((await post('198.51.100.5', multipart)).status).toBe(415);
  expect((await post('198.51.100.6', 'email=other@example.test', 'text/plain')).status).toBe(415);
});

// Gegenlesen PR #78 (medium): der Speicher der Zähler bleibt begrenzt.
test('counters keep a bounded key per account and expired ones are swept', async () => {
  await setup();
  const state = (globalThis as unknown as Record<symbol, Map<string, unknown>>)[Symbol.for('packbinder.auth.sign-in-limit')];
  await server(`${'x'.repeat(200_000)}@example.test`, WRONG, '192.0.2.50');
  expect(Math.max(...[...state.keys()].map(k => k.length))).toBeLessThan(100);
  vi.setSystemTime(new Date('2026-11-02T10:00:11Z'));
  await server('nobody@example.test', WRONG, '192.0.2.51');
  // Die Stundenzähler bleiben über das kurze Fenster hinaus, alle anderen fallen weg; nach der Stunde auch sie.
  expect(state.size).toBe(4);
  vi.setSystemTime(new Date('2026-11-02T11:00:12Z'));
  await server('nobody3@example.test', WRONG, '192.0.2.52');
  expect(state.size).toBe(3);
});

// Nachprüfung PR #78 (high): die Route muss dasselbe Konto zählen, das Better Auth prüft. Ein doppelter Schlüssel in Formulardaten
// zählte den ersten Wert, geprüft wurde der letzte; im JSON gewinnt auf beiden Seiten der letzte.
test('a doubled email key cannot count a decoy while the victim is checked', async () => {
  await setup();
  const raw = async (ip: string, body: string, type: string) => {
    const headers = from(ip); headers.set('origin', 'http://localhost:3000'); headers.set('content-type', type);
    const res = await POST(new Request('http://localhost:3000/api/auth/sign-in/email', { method: 'POST', headers, body }));
    return res.status === 429 ? ((await res.json()) as { code?: string }).code : res.status;
  };
  const form = (ip: string, password: string, ...emails: string[]) =>
    raw(ip, new URLSearchParams([...emails.map(e => ['email', e]), ['password', password]]).toString(), 'application/x-www-form-urlencoded');
  for (let i = 0; i < 5; i++) expect(await form(`198.51.100.${10 + i}`, WRONG, 'koeder@example.test', 'rate@example.test')).toBe(400);
  expect(await form('198.51.100.20', TEST_PASSWORD, 'koeder@example.test', 'rate@example.test')).toBe(400);
  expect(await form('198.51.100.21', TEST_PASSWORD)).toBe(400);
  // Abgelehnte Anfragen prüfen kein Passwort und sperren niemanden; der einfache Schlüssel gilt weiter.
  expect(await form('198.51.100.22', TEST_PASSWORD, 'rate@example.test')).toBe(200);
  const json = (ip: string, password: string) => raw(ip, `{"email":"koeder@example.test","email":"other@example.test","password":"${password}"}`, 'application/json');
  for (let i = 0; i < 3; i++) expect(await json(`198.51.100.${30 + i}`, WRONG)).toBe(401);
  expect(await json('198.51.100.40', TEST_PASSWORD)).toBe('SIGN_IN_LIMIT');
  expect(await server('other@example.test', TEST_PASSWORD, '198.51.100.41')).toBe('SIGN_IN_LIMIT');
  expect(await server('koeder@example.test', WRONG, '198.51.100.42')).toBe('INVALID_EMAIL_OR_PASSWORD');
});

// Spec Nachtrag T8: Hinter Cloudflare hängt ein mitgeschicktes `X-Forwarded-For` eine zweite Adresse an, `getIP` liefert dann keine Adresse
// und der Zähler je Adresse fällt weg. `TRUSTED_IP_HEADER` nennt den Header, dem der Betreiber traut; ohne ihn bleibt Better Auths Verhalten.
async function behindProxy(env: Record<string, string> = {}) {
  const rt = await startTestRuntime({ dir: tmp(), cleanup, env: { REGISTRATION_OPEN: 'true', ...env } });
  for (const name of ['first', 'second', 'third', 'fourth']) await signUpServer(validBody(`${name}@example.test`));
  (await rt.auth.$context).rateLimit.enabled = true;
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-02T10:00:00Z') });
  return rt;
}
const attempt = (email: string, client: string) => signInServer({ email, password: WRONG }, new Headers({ 'x-forwarded-for': `203.0.113.7, ${client}`, 'cf-connecting-ip': client })).then(() => 200, (e: { body?: { code?: string } }) => e.body?.code);

test('with TRUSTED_IP_HEADER the counter per address holds behind a proxy, whatever X-Forwarded-For says', async () => {
  await behindProxy({ TRUSTED_IP_HEADER: 'cf-connecting-ip' });
  // Drei Konten, also keine Grenze je Konto: nur der Zähler je Adresse kann greifen.
  for (const name of ['first', 'second', 'third']) await attempt(`${name}@example.test`, '192.0.2.1');
  expect(await attempt('fourth@example.test', '192.0.2.2')).not.toBe('SIGN_IN_LIMIT');
  expect(await attempt('fourth@example.test', '192.0.2.1')).toBe('SIGN_IN_LIMIT');
});

test('the trusted header is the only one read then', async () => {
  const trusted = await behindProxy({ TRUSTED_IP_HEADER: 'cf-connecting-ip' });
  expect(getIP(new Headers({ 'cf-connecting-ip': '192.0.2.1', 'x-forwarded-for': '203.0.113.7' }), trusted.auth.options)).toBe('192.0.2.1');
  expect(getIP(new Headers({ 'x-forwarded-for': '203.0.113.7' }), trusted.auth.options)).not.toBe('203.0.113.7');
});

test('without it Better Auth reads its default', async () => {
  const plain = await behindProxy();
  expect(getIP(new Headers({ 'cf-connecting-ip': '192.0.2.1', 'x-forwarded-for': '203.0.113.7' }), plain.auth.options)).toBe('203.0.113.7');
});

// TCG-1, Aussperren (OWASP „Device Cookies“): Ein Browser, der sich schon angemeldet hat, fällt nicht unter die Kontosperre, die Fremde auslösen können.
const DEVICE = 'better-auth.device';
const deviceOf = (headers: Headers) => headers.getSetCookie().find(entry => entry.startsWith(`${DEVICE}=`));
const signedIn = async (email: string, ip: string) => {
  const { headers } = await signInServer({ email, password: TEST_PASSWORD }, from(ip));
  const line = deviceOf(headers); expect(line).toBeDefined();
  return line!.split(';')[0];
};
const device = (ip: string, cookie: string) => { const headers = from(ip); headers.set('cookie', cookie); return headers; };
const serverWith = (email: string, password: string, ip: string, cookie: string) => signInServer({ email, password }, device(ip, cookie)).then(() => 200, (e: { statusCode?: number; body?: { code?: string } }) => e.body?.code ?? e.statusCode);
const httpWith = async (email: string, password: string, ip: string, cookie: string) => {
  const res = await POST(authRequest('/sign-in/email', { body: { email, password }, headers: device(ip, cookie) }));
  return res.status === 429 ? ((await res.json()) as { code?: string }).code ?? 429 : res.status;
};
const lockAccount = async (email: string) => { for (let i = 0; i < 3; i++) await server(email, WRONG, `192.0.2.${i + 1}`); };

test('a foreign lockout does not refuse a device with a valid cookie, on both ways; without the cookie it does', async () => {
  await setup();
  const cookie = await signedIn('rate@example.test', '203.0.113.20');
  await lockAccount('rate@example.test');
  expect(await server('rate@example.test', TEST_PASSWORD, '203.0.113.21')).toBe('SIGN_IN_LIMIT');
  expect(await http('rate@example.test', TEST_PASSWORD, '203.0.113.22')).toBe('SIGN_IN_LIMIT');
  expect(await serverWith('RATE@example.test', TEST_PASSWORD, '203.0.113.23', cookie)).toBe(200);
  expect(await httpWith('rate@example.test', TEST_PASSWORD, '203.0.113.24', cookie)).toBe(200);
});

test('a manipulated cookie or the cookie of another account counts like none', async () => {
  await setup();
  const own = await signedIn('rate@example.test', '203.0.113.20'); const foreign = await signedIn('other@example.test', '203.0.113.20');
  await lockAccount('rate@example.test');
  const [name, value] = own.split('='); const [id, until, signature] = value.split('.');
  expect(signature).toBeDefined();
  const flipped = `${signature.startsWith('A') ? 'B' : 'A'}${signature.slice(1)}`;
  for (const cookie of [foreign, `${name}=${id}.${until}.${flipped}`, `${name}=${id}x.${until}.${signature}`, `${name}=${id}.${Number(until) + 1}.${signature}`, `${name}=${id}.${signature}`, `${name}=${id}`, `${name}=.${until}.${signature}`, `${name}=${value}.x`, `${name}=`]) {
    expect(await serverWith('rate@example.test', TEST_PASSWORD, '203.0.113.30', cookie)).toBe('SIGN_IN_LIMIT');
    expect(await httpWith('rate@example.test', TEST_PASSWORD, '203.0.113.31', cookie)).toBe('SIGN_IN_LIMIT');
  }
});

test('attempts with a valid cookie have their own counter: they do not lock the account and lock only that device', async () => {
  await setup();
  const cookie = await signedIn('rate@example.test', '203.0.113.20'); const second = await signedIn('rate@example.test', '203.0.113.20');
  for (let i = 0; i < 3; i++) expect(await serverWith('rate@example.test', WRONG, `198.51.100.${60 + i}`, cookie)).toBe('INVALID_EMAIL_OR_PASSWORD');
  expect(await serverWith('rate@example.test', TEST_PASSWORD, '198.51.100.70', cookie)).toBe('SIGN_IN_LIMIT');
  expect(await serverWith('rate@example.test', TEST_PASSWORD, '198.51.100.71', second)).toBe(200);
  expect(await server('rate@example.test', TEST_PASSWORD, '198.51.100.72')).toBe(200);
  vi.setSystemTime(new Date('2026-11-02T10:00:11Z'));
  expect(await serverWith('rate@example.test', TEST_PASSWORD, '198.51.100.70', cookie)).toBe(200);
});

test('the limit per address still holds for a device with a valid cookie', async () => {
  await setup();
  const cookie = await signedIn('rate@example.test', '203.0.113.20');
  for (const email of ['nobody@example.test', 'nobody2@example.test', 'nobody3@example.test']) await server(email, WRONG, '198.51.100.80');
  expect(await serverWith('rate@example.test', TEST_PASSWORD, '198.51.100.80', cookie)).toBe('SIGN_IN_LIMIT');
});

test('simultaneous attempts with one cookie cannot slip past its limit', async () => {
  await setup();
  const cookie = await signedIn('rate@example.test', '203.0.113.20');
  const results = await Promise.all([...Array.from({ length: 20 }, (_, i) => serverWith('rate@example.test', WRONG, `192.0.2.${i + 1}`, cookie)),
    serverWith('rate@example.test', TEST_PASSWORD, '192.0.2.99', cookie)]);
  expect(results.filter(r => r === 'INVALID_EMAIL_OR_PASSWORD')).toHaveLength(3);
  expect(results.filter(r => r === 'SIGN_IN_LIMIT')).toHaveLength(18);
  expect(results.at(-1)).toBe('SIGN_IN_LIMIT');
});

test('the cookie is set only after a successful sign-in on both ways, with the attributes of the session', async () => {
  await setup();
  await expect(signInServer({ email: 'rate@example.test', password: WRONG }, from('203.0.113.40'))).rejects.toMatchObject({ statusCode: 401 });
  expect(deviceOf((await POST(authRequest('/sign-in/email', { body: { email: 'rate@example.test', password: WRONG }, headers: from('203.0.113.41') }))).headers)).toBeUndefined();
  const line = deviceOf((await POST(authRequest('/sign-in/email', { body: { email: 'rate@example.test', password: TEST_PASSWORD }, headers: from('203.0.113.42') }))).headers);
  expect(line).toMatch(/Max-Age=31536000/); expect(line).toMatch(/HttpOnly/); expect(line).toMatch(/SameSite=Lax/i); expect(line).not.toMatch(/Secure/);
});

test('with an https BASE_URL the cookie is Secure and still recognised', async () => {
  const rt = await startTestRuntime({ dir: tmp(), cleanup, env: { REGISTRATION_OPEN: 'true', BASE_URL: 'https://packbinder.example.test' } });
  await signUpServer(validBody('rate@example.test'));
  (await rt.auth.$context).rateLimit.enabled = true;
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-02T10:00:00Z') });
  const { headers } = await signInServer({ email: 'rate@example.test', password: TEST_PASSWORD }, from('203.0.113.50'));
  const line = headers.getSetCookie().find(entry => entry.startsWith(`__Secure-${DEVICE}=`));
  expect(line).toMatch(/; Secure/);
  await lockAccount('rate@example.test');
  expect(await serverWith('rate@example.test', TEST_PASSWORD, '203.0.113.51', line!.split(';')[0])).toBe(200);
});

test('the cookie outlives signing out and a changed password', async () => {
  await setup();
  const { headers } = await signInServer({ email: 'rate@example.test', password: TEST_PASSWORD }, from('203.0.113.60'));
  const cookie = deviceOf(headers)!.split(';')[0]; const session = cookieHeaders(headers);
  const out = await POST(authRequest('/sign-out', { body: {}, headers: session }));
  expect(out.status).toBe(200); expect(deviceOf(out.headers)).toBeUndefined();
  const newPassword = `${TEST_PASSWORD}-neu`;
  const again = await signInServer({ email: 'rate@example.test', password: TEST_PASSWORD }, device('203.0.113.61', cookie));
  await changePasswordServer(cookieHeaders(again.headers), { currentPassword: TEST_PASSWORD, newPassword });
  expect(await serverWith('rate@example.test', WRONG, '203.0.113.62', cookie)).toBe('INVALID_EMAIL_OR_PASSWORD');
  await lockAccount('rate@example.test');
  expect(await serverWith('rate@example.test', newPassword, '203.0.113.63', cookie)).toBe(200);
});

// Die Server Action bekommt Next.js' `HeadersAdapter`: ein `Headers`, das selbst ein Feld `headers` hat (E2E-Lauf, TCG-1).
test('the device cookie is read from the headers object of a Server Action', async () => {
  await setup();
  const cookie = await signedIn('rate@example.test', '203.0.113.20');
  await lockAccount('rate@example.test');
  const headers = HeadersAdapter.seal(HeadersAdapter.from({ 'x-forwarded-for': '203.0.113.21', cookie }));
  await expect(signInServer({ email: 'rate@example.test', password: TEST_PASSWORD }, headers as Headers)).resolves.toBeDefined();
});

// TCG-1, Dauerbeschuss: Neben drei je zehn Sekunden höchstens zehn Fehlversuche je Stunde.
const at = (seconds: number) => vi.setSystemTime(new Date(Date.parse('2026-11-02T10:00:00Z') + seconds * 1000));

test('at most ten failed attempts per hour and account, spread out so the short window never fires; refused until the hour ends', async () => {
  await setup();
  for (let i = 0; i < 10; i++) { at(i * 11); expect(await server('rate@example.test', WRONG, `192.0.2.${i + 1}`)).toBe('INVALID_EMAIL_OR_PASSWORD'); }
  at(10 * 11); expect(await server('RATE@example.test', TEST_PASSWORD, '192.0.2.50')).toBe('SIGN_IN_LIMIT');
  expect(await http('rate@example.test', TEST_PASSWORD, '192.0.2.51')).toBe('SIGN_IN_LIMIT');
  expect(await server('other@example.test', TEST_PASSWORD, '192.0.2.52')).toBe(200);
  at(3599); expect(await server('rate@example.test', TEST_PASSWORD, '192.0.2.53')).toBe('SIGN_IN_LIMIT');
  at(3600); expect(await server('rate@example.test', TEST_PASSWORD, '192.0.2.54')).toBe(200);
});

test('successful sign-ins do not use up the hour', async () => {
  await setup();
  for (let i = 0; i < 12; i++) { at(i * 11); expect(await server('rate@example.test', TEST_PASSWORD, `192.0.2.${i + 1}`)).toBe(200); }
});

test('the hourly lock of an account does not refuse a device with a valid cookie', async () => {
  await setup();
  const cookie = await signedIn('rate@example.test', '203.0.113.20');
  for (let i = 0; i < 10; i++) { at(i * 11); await server('rate@example.test', WRONG, `192.0.2.${i + 1}`); }
  at(10 * 11); expect(await server('rate@example.test', TEST_PASSWORD, '192.0.2.50')).toBe('SIGN_IN_LIMIT');
  expect(await serverWith('rate@example.test', TEST_PASSWORD, '192.0.2.51', cookie)).toBe(200);
});

test('a device cookie has the same ten per hour, on its own counter', async () => {
  await setup();
  const cookie = await signedIn('rate@example.test', '203.0.113.20');
  for (let i = 0; i < 10; i++) { at(i * 11); expect(await serverWith('rate@example.test', WRONG, `192.0.2.${i + 1}`, cookie)).toBe('INVALID_EMAIL_OR_PASSWORD'); }
  at(10 * 11); expect(await serverWith('rate@example.test', TEST_PASSWORD, '192.0.2.50', cookie)).toBe('SIGN_IN_LIMIT');
  expect(await server('rate@example.test', TEST_PASSWORD, '192.0.2.51')).toBe(200);
});

test('simultaneous attempts cannot slip past the hourly limit either', async () => {
  await setup();
  for (let i = 0; i < 9; i++) { at(i * 11); await server('rate@example.test', WRONG, `192.0.2.${i + 1}`); }
  at(9 * 11);
  const results = await Promise.all(Array.from({ length: 5 }, (_, i) => server('rate@example.test', WRONG, `192.0.2.${i + 20}`)));
  expect(results.filter(r => r === 'INVALID_EMAIL_OR_PASSWORD')).toHaveLength(1);
  expect(results.filter(r => r === 'SIGN_IN_LIMIT')).toHaveLength(4);
});

// Codex-Gegenlesen PR #89 (low): „ein Jahr“ gilt auch serverseitig, eine alte Kopie läuft ab.
test('an expired cookie counts like none on both ways; before that it works', async () => {
  await setup();
  const cookie = await signedIn('rate@example.test', '203.0.113.20');
  const day = 86_400;
  at(364 * day); await lockAccount('rate@example.test');
  expect(await serverWith('rate@example.test', TEST_PASSWORD, '203.0.113.21', cookie)).toBe(200);
  expect(await httpWith('rate@example.test', TEST_PASSWORD, '203.0.113.22', cookie)).toBe(200);
  at(365 * day + 1); await lockAccount('rate@example.test');
  expect(await serverWith('rate@example.test', TEST_PASSWORD, '203.0.113.23', cookie)).toBe('SIGN_IN_LIMIT');
  expect(await httpWith('rate@example.test', TEST_PASSWORD, '203.0.113.24', cookie)).toBe('SIGN_IN_LIMIT');
});

// Codex-Gegenlesen PR #89 (high): Aktive Sperren dürfen nicht durch eine Schlüssel-Flut verdrängt werden.
const CAPACITY = 100_000;
const START = Date.parse('2026-11-02T10:00:00Z');
const counters = () => (globalThis as unknown as Record<symbol, Map<string, { count: number; until: number }>>)[Symbol.for('packbinder.auth.sign-in-limit')];
/** Füllt die Zähler mit aktiven fremden Einträgen bis zur Größe `size`. */
const fill = (size: number, until = START + 2 * 3_600_000) => { const map = counters(); for (let i = 0; map.size < size; i++) map.set(`filler|${i}`, { count: 1, until }); };
const hourKeys = () => [...counters().keys()].filter(key => key.startsWith('hour|email|'));
const tick = () => new Promise(resolve => setImmediate(resolve));
function held(rt: Awaited<ReturnType<typeof setup>>, email: string, ip: string, failed = false) {
  let finish!: () => void; const gate = new Promise<void>(resolve => { finish = resolve; });
  return { finish, done: limitSignIn(rt.auth, from(ip), email, () => gate, () => failed) };
}

test('a flood of invalid addresses over the real sign-in leaves no keys and removes neither the hourly nor the device lock', async () => {
  await setup();
  const cookie = await signedIn('rate@example.test', '203.0.113.20');
  for (let i = 0; i < 10; i++) { at(i * 11); await server('rate@example.test', WRONG, `192.0.2.${i + 1}`); }
  for (let i = 0; i < 10; i++) { at((10 + i) * 11); await serverWith('rate@example.test', WRONG, `192.0.2.${i + 21}`, cookie); }
  at(220); fill(CAPACITY - 30);
  const before = counters().size;
  for (let i = 0; i < 30; i++) expect(await server(`kein-gueltiger-name-${i}`, WRONG, '198.51.100.90')).not.toBe('SIGN_IN_LIMIT');
  // Das Aufräumen beim ersten Versuch kann abgelaufene kurze Zähler entfernen; hinzukommen darf nichts.
  expect(counters().size).toBeLessThanOrEqual(before);
  expect(await server('rate@example.test', TEST_PASSWORD, '198.51.100.91')).toBe('SIGN_IN_LIMIT');
  expect(await serverWith('rate@example.test', TEST_PASSWORD, '198.51.100.92', cookie)).toBe('SIGN_IN_LIMIT');
});

test('successful sign-ins and invalid input leave no keys behind', async () => {
  await setup();
  await signedIn('rate@example.test', '203.0.113.20');
  await server('kein-gueltiger-name', WRONG, '203.0.113.21');
  expect(counters().size).toBe(0);
});

test('a running reservation survives the sweep and is removed only when it ends', async () => {
  const rt = await setup();
  const attempt = held(rt, 'rate@example.test', '192.0.2.70'); await tick();
  expect(hourKeys()).toHaveLength(1);
  at(11); expect(await server('other@example.test', WRONG, '192.0.2.71')).toBe('INVALID_EMAIL_OR_PASSWORD');
  expect(hourKeys()).toHaveLength(2);
  attempt.finish(); await attempt.done;
  expect(hourKeys()).toHaveLength(1);
});

test('releasing one reservation keeps the entry while another still holds it', async () => {
  const rt = await setup();
  const first = held(rt, 'rate@example.test', '192.0.2.70'); const second = held(rt, 'rate@example.test', '192.0.2.71'); await tick();
  first.finish(); await first.done;
  expect(hourKeys()).toHaveLength(1);
  second.finish(); await second.done;
  expect(hourKeys()).toHaveLength(0);
});

test('a reservation from an expired window does not delete the entry that replaced it', async () => {
  const rt = await setup();
  const old = held(rt, 'rate@example.test', '192.0.2.70'); await tick();
  at(3601); expect(await server('rate@example.test', WRONG, '192.0.2.71')).toBe('INVALID_EMAIL_OR_PASSWORD');
  old.finish(); await old.done;
  expect(hourKeys()).toHaveLength(1);
  expect(counters().get(hourKeys()[0])?.count).toBe(1);
});

test('a full table refuses new keys before the password check and keeps existing ones', async () => {
  await setup();
  expect(await server('rate@example.test', WRONG, '192.0.2.71')).toBe('INVALID_EMAIL_OR_PASSWORD');
  fill(CAPACITY);
  expect(await server('other@example.test', TEST_PASSWORD, '192.0.2.72')).toBe('SIGN_IN_LIMIT');
  expect(counters().size).toBe(CAPACITY);
  expect(await server('rate@example.test', TEST_PASSWORD, '192.0.2.71')).toBe(200);
  expect(counters().size).toBe(CAPACITY);
  expect(hourKeys()).toHaveLength(1);
});

test('the bound is exact, also for the several keys of one attempt', async () => {
  await setup();
  fill(CAPACITY - 2);
  expect(await server('rate@example.test', WRONG, '192.0.2.71')).toBe('SIGN_IN_LIMIT');
  expect(counters().size).toBe(CAPACITY - 2);
  counters().delete('filler|0');
  expect(await server('rate@example.test', WRONG, '192.0.2.71')).toBe('INVALID_EMAIL_OR_PASSWORD');
  expect(counters().size).toBe(CAPACITY);
});

test('once entries expire there is room again', async () => {
  await setup();
  fill(CAPACITY, START + 3_600_000);
  expect(await server('rate@example.test', TEST_PASSWORD, '192.0.2.71')).toBe('SIGN_IN_LIMIT');
  at(3601);
  expect(await server('rate@example.test', TEST_PASSWORD, '192.0.2.71')).toBe(200);
});

// Issue #90: Ungeprüfte, gleichzeitige Versuche dürfen die Obergrenze nicht füllen und kein angemeldetes Gerät aussperren.
const many = (n: number, email: (i: number) => string, rt: Awaited<ReturnType<typeof setup>>) =>
  Array.from({ length: n }, (_, i) => held(rt, email(i), `10.${(i >> 8) & 255}.${i & 255}.1`));

test('parallel attempts with an invalid email from many addresses reserve nothing; a device with a valid cookie gets through meanwhile', async () => {
  const rt = await setup();
  const cookie = await signedIn('rate@example.test', '203.0.113.20');
  fill(CAPACITY - 150);
  const attempts = many(50, i => `kein-gueltiger-name-${i}`, rt); await tick();
  expect(counters().size).toBe(CAPACITY - 150);
  expect(await http('kein-gueltiger-name', WRONG, '198.51.100.93')).toBe(400);
  expect(await serverWith('rate@example.test', TEST_PASSWORD, '198.51.100.94', cookie)).toBe(200);
  expect(await httpWith('rate@example.test', TEST_PASSWORD, '198.51.100.95', cookie)).toBe(200);
  for (const attempt of attempts) attempt.finish();
  await Promise.all(attempts.map(attempt => attempt.done));
  expect(counters().size).toBe(CAPACITY - 150);
});

test('pending attempts with valid-looking emails are bounded separately; a device with a valid cookie is not', async () => {
  const rt = await setup();
  const cookie = await signedIn('rate@example.test', '203.0.113.20');
  const attempts = many(1_000, i => `unbekannt-${i}@example.test`, rt); await tick();
  expect(counters().size).toBeLessThanOrEqual(3_000);
  expect(await server('other@example.test', TEST_PASSWORD, '198.51.100.96')).toBe('SIGN_IN_LIMIT');
  expect(await serverWith('rate@example.test', TEST_PASSWORD, '198.51.100.97', cookie)).toBe(200);
  for (const attempt of attempts) attempt.finish();
  await Promise.all(attempts.map(attempt => attempt.done));
  expect(await server('other@example.test', TEST_PASSWORD, '198.51.100.96')).toBe(200);
});

test('a full table still lets a device with a valid cookie in, from its own reserve', async () => {
  await setup();
  const cookie = await signedIn('rate@example.test', '203.0.113.20');
  fill(CAPACITY);
  expect(await server('rate@example.test', TEST_PASSWORD, '198.51.100.98')).toBe('SIGN_IN_LIMIT');
  expect(await serverWith('rate@example.test', TEST_PASSWORD, '198.51.100.98', cookie)).toBe(200);
  expect(await httpWith('rate@example.test', TEST_PASSWORD, '198.51.100.99', cookie)).toBe(200);
});

// Gegenlesen PR #98 (Codex, medium): Geräteversuche zählen nicht gegen die allgemeine Grenze laufender Versuche, sind aber je Konto des Cookies
// auf wenige gleichzeitig laufende begrenzt; viele gesammelte Cookies eines Kontos erschöpfen so weder Reserve noch Tabelle.
const RESERVE = 10_000;
async function cookiesOf(rt: Awaited<ReturnType<typeof setup>>, email: string, n: number) {
  const { secret } = await rt.auth.$context;
  return Array.from({ length: n }, () => `${DEVICE}=${newDeviceCookie(secret, email)}`);
}
function heldWith(rt: Awaited<ReturnType<typeof setup>>, email: string, ip: string, cookie: string) {
  let finish!: () => void; const gate = new Promise<void>(resolve => { finish = resolve; });
  return { finish, done: limitSignIn(rt.auth, device(ip, cookie), email, () => gate, () => false).then(() => 200, (e: { body?: { code?: string } }) => e.body?.code) };
}

test('many held device attempts with many cookies of one account exhaust neither reserve nor table; a foreign device gets through', async () => {
  const rt = await setup();
  const own = await signedIn('rate@example.test', '203.0.113.20');
  const cookies = await cookiesOf(rt, 'other@example.test', 50);
  fill(CAPACITY + RESERVE - 12);
  const attempts = cookies.map((cookie, i) => heldWith(rt, 'other@example.test', `10.1.${i}.1`, cookie)); await tick();
  expect(counters().size).toBeLessThanOrEqual(CAPACITY + RESERVE - 3);
  expect(await serverWith('rate@example.test', TEST_PASSWORD, '198.51.100.80', own)).toBe(200);
  for (const attempt of attempts) attempt.finish();
  const codes = await Promise.all(attempts.map(attempt => attempt.done));
  expect(codes.filter(code => code === 200)).toHaveLength(3);
  expect(codes.filter(code => code === 'SIGN_IN_LIMIT')).toHaveLength(47);
});

test('held device attempts do not count against the pending bound of attempts without a cookie', async () => {
  const rt = await setup();
  const cookies = await cookiesOf(rt, 'rate@example.test', 3);
  const plain = many(999, i => `unbekannt-${i}@example.test`, rt);
  const devices = cookies.map((cookie, i) => heldWith(rt, 'rate@example.test', `10.2.${i}.1`, cookie)); await tick();
  expect(await server('other@example.test', TEST_PASSWORD, '198.51.100.81')).toBe(200);
  for (const attempt of [...plain, ...devices]) attempt.finish();
  await Promise.all([...plain.map(a => a.done), ...devices.map(a => a.done)]);
});

// #105: Der eigene Passwortwechsel prüft das aktuelle Passwort über dieselbe Drosselung wie die Anmeldung, auf beiden Wegen.
test('wrong current passwords count like failed sign-ins on both ways; the eleventh ends in SIGN_IN_LIMIT and the password stays', async () => {
  await setup();
  const { headers } = await signInServer({ email: 'rate@example.test', password: TEST_PASSWORD }, from('203.0.113.70'));
  const session = (ip: string) => { const h = cookieHeaders(headers); h.set('x-forwarded-for', ip); return h; };
  const body = { currentPassword: WRONG, newPassword: `${TEST_PASSWORD}-neu` };
  const viaServer = (ip: string) => changePasswordServer(session(ip), body).then(() => 200, (e: { body?: { code?: string } }) => e.body?.code);
  const viaHttp = async (ip: string) => { const res = await POST(authRequest('/change-password', { body, headers: session(ip) })); return ((await res.json()) as { code?: string }).code ?? res.status; };
  const codes = [];
  for (let i = 0; i < 10; i++) { at(i * 11); codes.push(await (i % 2 ? viaHttp : viaServer)(`192.0.2.${i + 1}`)); }
  expect(codes).toEqual(Array(10).fill('INVALID_PASSWORD'));
  at(10 * 11);
  expect(await viaServer('192.0.2.50')).toBe('SIGN_IN_LIMIT');
  expect(await viaHttp('192.0.2.51')).toBe('SIGN_IN_LIMIT');
  // Auch das richtige Passwort wartet, bis die Stunde um ist; das Passwort blieb.
  expect(await changePasswordServer(session('192.0.2.52'), { ...body, currentPassword: TEST_PASSWORD }).then(() => 200, (e: { body?: { code?: string } }) => e.body?.code)).toBe('SIGN_IN_LIMIT');
  expect(await server('rate@example.test', TEST_PASSWORD, '192.0.2.53')).toBe(200);
});
test('three wrong current passwords within ten seconds block the fourth', async () => {
  await setup();
  const { headers } = await signInServer({ email: 'rate@example.test', password: TEST_PASSWORD }, from('203.0.113.80'));
  const body = { currentPassword: WRONG, newPassword: `${TEST_PASSWORD}-neu` };
  const codes = [];
  for (let i = 0; i < 4; i++) {
    const h = cookieHeaders(headers); h.set('x-forwarded-for', `192.0.2.${i + 1}`);
    codes.push(await changePasswordServer(h, body).then(() => 200, (e: { body?: { code?: string } }) => e.body?.code));
  }
  expect(codes).toEqual(['INVALID_PASSWORD', 'INVALID_PASSWORD', 'INVALID_PASSWORD', 'SIGN_IN_LIMIT']);
});
