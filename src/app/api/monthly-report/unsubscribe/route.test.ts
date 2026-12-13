import { signUpConfirmed as signUpServer } from '../../../../../tests/helpers/auth';
import { createHash, randomBytes } from 'node:crypto';
import { afterEach, expect, test, vi } from 'vitest';
import { startTestRuntime, validBody } from '../../../../../tests/helpers/auth';
import { useCleanup, useTmpDir } from '../../../../../tests/helpers/tmp';
import { tableSnapshot } from '../../../../../tests/helpers/migration';
import { getMonthlyReport, saveMonthlyReport } from '../../../../core/pricing/monthly-report';
import { claimMonthlyReport, writeMonthlyReportSetting } from '../../../../core/pricing/repo/monthly-report';
import { POST } from './route';

const tmp = useTmpDir();
const cleanup = useCleanup();
afterEach(() => { vi.unstubAllEnvs(); });
const ORIGIN = 'http://localhost:3000';

async function setup() {
  const rt = await startTestRuntime({ dir: tmp(), env: { REGISTRATION_OPEN: 'true' }, cleanup });
  const accounts: { userId: string; role: 'user'; db: typeof rt.db }[] = [];
  for (const name of ['a', 'b']) {
    const { user } = await signUpServer(validBody(`${name}@example.test`));
    const ctx = { userId: user.id, role: 'user' as const, db: rt.db };
    await saveMonthlyReport(ctx, { on: true }, { mail: true });
    accounts.push(ctx);
  }
  /** Neuer Bericht für `month`: ersetzt den Link wie der Job (§2.2) und liefert den Klartext. */
  const issue = (ctx: (typeof accounts)[number], month: string) => {
    const token = randomBytes(32).toString('base64url');
    writeMonthlyReportSetting(ctx, { on: true, last: '2000-01' });
    expect(claimMonthlyReport(ctx, month, createHash('sha256').update(token).digest('hex'), 'now')).toBeTruthy();
    return token;
  };
  return { rt, a: accounts[0], b: accounts[1], issue };
}
const post = (body: string, init: { origin?: string; type?: string; locale?: string; length?: string } = {}) => POST(new Request(`${ORIGIN}/api/monthly-report/unsubscribe?locale=${init.locale ?? 'de'}`, {
  method: 'POST', body, headers: { origin: init.origin ?? ORIGIN, 'content-type': init.type ?? 'application/x-www-form-urlencoded', ...(init.length ? { 'content-length': init.length } : {}) } }));
const form = (token: string) => new URLSearchParams({ token }).toString();

// Spec Monatsbericht §4 Abnahme 3: der Knopf schaltet aus, ohne Sitzung; danach ist der Link verbraucht, ein ersetzter Link ist ungültig.
test('a valid link switches the report off once; a used, replaced or wrong link is invalid without telling whether the account exists', async () => {
  const { rt, a, b, issue } = await setup();
  const old = issue(a, '2026-09'); const token = issue(a, '2026-10'); const other = issue(b, '2026-10');
  const before = tableSnapshot(rt.db);
  const done = await post(form(token));
  expect(done.status).toBe(303);
  expect(done.headers.get('location')).toBe(`${ORIGIN}/de/monatsbericht/abmelden?status=done`);
  expect(await getMonthlyReport(a)).toEqual({ on: false });
  expect(await getMonthlyReport(b)).toEqual({ on: true });
  // Nur der Schalter des Kontos und sein Token ändern sich, sonst nichts.
  const after = tableSnapshot(rt.db);
  const changed = before.filter(t => JSON.stringify(t.rows) !== JSON.stringify(after.find(x => x.name === t.name)!.rows)).map(t => t.name);
  expect(changed.sort()).toEqual(['monthly_report_token', 'user_preference']);
  for (const value of [token, old, other]) expect(JSON.stringify(after)).not.toContain(value);

  for (const used of [token, old, 'x'.repeat(43), 'short', '']) {
    const res = await post(form(used), { locale: 'en' });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`${ORIGIN}/en/monthly-report/unsubscribe?status=invalid`);
  }
  expect(await getMonthlyReport(b)).toEqual({ on: true });
});

test('two simultaneous clicks with the same link switch off once', async () => {
  const { a, issue } = await setup();
  const token = issue(a, '2026-10');
  const results = await Promise.all([post(form(token)), post(form(token))]);
  expect(results.map(r => r.headers.get('location')?.split('status=')[1]).sort()).toEqual(['done', 'invalid']);
  expect(await getMonthlyReport(a)).toEqual({ on: false });
});

test('wrong origin, wrong content type and a body over 1 KiB are refused before anything changes', async () => {
  const { a, issue } = await setup();
  const token = issue(a, '2026-10');
  expect((await post(form(token), { origin: 'http://evil.example' })).status).toBe(403);
  expect((await post(JSON.stringify({ token }), { type: 'application/json' })).status).toBe(415);
  expect((await post(`${form(token)}&pad=${'x'.repeat(1100)}`)).status).toBe(413);
  expect((await post(form(token), { length: '5000' })).status).toBe(413);
  expect(await getMonthlyReport(a)).toEqual({ on: true });
  expect((await post(form(token))).headers.get('location')).toContain('status=done');
});
