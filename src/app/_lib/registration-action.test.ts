import { expect, test, vi } from 'vitest';
import { fakeResend, startTestRuntime, validBody } from '../../../tests/helpers/auth';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { signUpServer } from '../../core/auth/policy';
import { readSetupCode } from '../../core/auth/setup-code';
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
const { register } = await import('./auth-actions');
const tmp = useTmpDir(); const cleanup = useCleanup();
test('registration action has a fixed public answer for new and known emails, including validation', async () => {
  const mail = fakeResend();
  await startTestRuntime({ dir: tmp(), cleanup, fetch: mail.fetch, env: { REGISTRATION_OPEN: 'true' } });
  await signUpServer(validBody('admin@example.test'));
  const form = (name: string) => {
    const f = new FormData(); for (const [k, v] of Object.entries(validBody('new@example.test', { name, language: 'de', image: 'https://example.test/x' }))) f.set(k, String(v)); return f;
  };
  expect(await register(form('New'))).toEqual({ ok: true });
  expect(await register(form('New'))).toEqual({ ok: true });
  expect(mail.mails).toHaveLength(1);
  expect(await register(form('  '))).toMatchObject({ ok: false, code: 'INVALID_NAME' });
});

test('empty instance without mail: first registration is confirmed and signed in', async () => {
  const rt = await startTestRuntime({ dir: tmp(), cleanup, env: { RESEND_API_KEY: '', MAIL_FROM: '' } });
  const f = new FormData();
  for (const [k, v] of Object.entries(validBody('first@example.test', { language: 'de', setupCode: readSetupCode(rt.config)! }))) f.set(k, String(v));
  expect(await register(f)).toEqual({ ok: true });
  expect(rt.db.$client.prepare('SELECT role, email_verified FROM user').get()).toEqual({ role: 'admin', email_verified: 1 });
  expect(rt.db.$client.prepare('SELECT count(*) AS n FROM session').get()).toEqual({ n: 1 });
  expect(rt.db.$client.prepare('SELECT * FROM verification').all()).toEqual([]);
});

test('invalid locale and country are rejected before lookup for known and unknown addresses', async () => {
  const rt = await startTestRuntime({ dir: tmp(), cleanup, env: { REGISTRATION_OPEN: 'true' } });
  await signUpServer(validBody('admin@example.test'));
  await signUpServer(validBody('known@example.test'));
  for (const email of ['known@example.test', 'unknown@example.test']) {
    for (const [patch, code] of [[{ language: 'fr', country: 'DE' }, 'INVALID_LANGUAGE'], [{ language: 'de', country: 'ZZ' }, 'INVALID_COUNTRY']] as const) {
      const form = new FormData();
      for (const [k, v] of Object.entries(validBody(email, { ...patch, name: 'Testkonto' }))) form.set(k, String(v));
      expect(await register(form)).toMatchObject({ ok: false, code });
    }
  }
  expect(rt.db.$client.prepare('SELECT count(*) AS n FROM user').get()).toEqual({ n: 2 });
});

// Spec Erster Start §2: Die Registrierung ist ein öffentlicher Weg; auf leerer Instanz nur mit dem Einrichtungscode, der danach verbraucht ist.
test('empty instance: the registration action needs the setup code, then the file is gone', async () => {
  const rt = await startTestRuntime({ dir: tmp(), cleanup, env: { RESEND_API_KEY: '', MAIL_FROM: '' } });
  const code = readSetupCode(rt.config)!;
  const form = (setupCode?: string) => {
    const f = new FormData(); for (const [k, v] of Object.entries(validBody('first@example.test', { language: 'de' }))) f.set(k, String(v));
    if (setupCode !== undefined) f.set('setupCode', setupCode); return f;
  };
  expect(await register(form())).toEqual({ ok: false, code: 'SETUP_CODE_INVALID', field: 'setupCode' });
  expect(await register(form('AAAA-AAAA-AAAA'))).toEqual({ ok: false, code: 'SETUP_CODE_INVALID', field: 'setupCode' });
  expect(rt.db.$client.prepare('SELECT count(*) AS n FROM user').get()).toEqual({ n: 0 });
  expect(await register(form(` ${code.toLowerCase()} `))).toEqual({ ok: true });
  expect(rt.db.$client.prepare('SELECT role FROM user').get()).toEqual({ role: 'admin' });
  expect(readSetupCode(rt.config)).toBeNull();
});
