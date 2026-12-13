import { signUpConfirmed as signUpServer } from '../../../../../tests/helpers/auth';
import { afterEach, expect, test } from 'vitest';
import { authRequest, startTestRuntime, validBody } from '../../../../../tests/helpers/auth';
import { scaled } from '../../../../../tests/helpers/time';
import { useCleanup, useTmpDir } from '../../../../../tests/helpers/tmp';

import { resetSignInLimit } from '../../../../core/auth/sign-in-limit';
import { POST } from './route';

// Gegenlesen #83 (high): 192 MiB JSON von einer gesperrten Adresse trieben den Prozess auf 911.752 KiB maxRSS. Fester V8-Heap 384 MiB (`test:memory`).
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => resetSignInLimit());
const MIB = 1024 * 1024; const TOTAL = 192;
function big(head: string) {
  const encoder = new TextEncoder(); const chunk = encoder.encode('x'.repeat(MIB)); const stats = { pulled: 0 };
  const body = new ReadableStream<Uint8Array>({ pull(controller) { if (stats.pulled === TOTAL) { controller.close(); return; } controller.enqueue(stats.pulled === 0 ? encoder.encode(head) : chunk); stats.pulled++; } }, { highWaterMark: 0 });
  return { stats, body };
}
const request = (ip: string, body: ReadableStream<Uint8Array>) => new Request('http://localhost:3000/api/auth/sign-in/email',
  { method: 'POST', headers: { 'x-forwarded-for': ip, origin: 'http://localhost:3000', 'content-type': 'application/json' }, body, duplex: 'half' } as RequestInit);

test('192 MiB to the sign-in stay unread: locked address and open address', async () => {
  const rt = await startTestRuntime({ dir: tmp(), cleanup, env: { REGISTRATION_OPEN: 'true' } });
  await signUpServer(validBody('rate@example.test'));
  (await rt.auth.$context).rateLimit.enabled = true;
  const before = process.resourceUsage().maxRSS;
  const open = big('{"email":"rate@example.test","password":"');
  expect((await POST(request('192.0.2.1', open.body))).status).toBe(413);
  expect(open.stats.pulled).toBeLessThanOrEqual(2);
  for (let i = 0; i < 3; i++) expect((await POST(authRequest('/sign-in/email', { body: { email: 'rate@example.test', password: 'invalid-password' }, headers: new Headers({ 'x-forwarded-for': '192.0.2.2' }) }))).status).toBe(401);
  const locked = big('{"email":"rate@example.test","password":"');
  expect((await POST(request('192.0.2.2', locked.body))).status).toBe(429);
  expect(locked.stats.pulled).toBe(0);
  const grown = process.resourceUsage().maxRSS - before;
  process.stdout.write(`${JSON.stringify({ phase: 'auth-body', maxRSS: process.resourceUsage().maxRSS, grownKiB: grown })}\n`);
  expect(grown).toBeLessThan(64 * 1024);
  expect(process.resourceUsage().maxRSS).toBeLessThan(1_048_576);
}, scaled(60_000));
