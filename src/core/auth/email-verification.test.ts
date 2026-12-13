import { expect, test } from 'vitest';
import { POST } from '../../app/api/auth/[...all]/route';
import { authRequest, fakeResend, startTestRuntime, TEST_PASSWORD, validBody } from '../../../tests/helpers/auth';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { signInServer, signUpServer } from './policy';
const tmp = useTmpDir(); const cleanup = useCleanup();
test('new registration and duplicate have identical public responses, send once and never create a session', async () => {
  const mail = fakeResend();
  const rt = await startTestRuntime({ dir: tmp(), cleanup, fetch: mail.fetch, env: { REGISTRATION_OPEN: 'true' } });
  await signUpServer(validBody('admin@example.test'));
  const request = () => POST(authRequest('/sign-up/email', { body: validBody('new@example.test', { image: 'https://example.test/x' }) }));
  const fresh = await request(); const duplicate = await request();
  expect(await fresh.json()).toEqual({ ok: true });
  expect(await duplicate.json()).toEqual({ ok: true });
  expect([fresh.status, duplicate.status]).toEqual([200, 200]);
  expect(fresh.headers.get('set-cookie')).toBeNull();
  expect(mail.mails).toHaveLength(1);
  expect(mail.mails[0].text).toContain('/de/bestaetigen?token=');
  expect(rt.db.$client.prepare('SELECT * FROM session').all()).toHaveLength(0);
  for (const email of ['new@example.test', 'other@example.test']) {
    const bad = await POST(authRequest('/sign-up/email', { body: validBody(email, { name: '   ' }) }));
    expect(bad.status).toBe(400);
    expect((await bad.json()).code).toBe('INVALID_NAME');
  }
  await expect(signInServer({ email: 'new@example.test', password: 'wrong' })).rejects.toMatchObject({ statusCode: 401 });
  for (let i = 0; i < 4; i++) await expect(signInServer({ email: 'new@example.test', password: TEST_PASSWORD })).rejects.toMatchObject({ statusCode: 403, body: { code: 'EMAIL_NOT_VERIFIED' } });
  expect(mail.mails).toHaveLength(3);
  expect(rt.db.$client.prepare('SELECT * FROM session').all()).toHaveLength(0);
});

test('an old unverified account cannot renew its cleanup protection by signing in', async () => {
  const mail = fakeResend();
  const rt = await startTestRuntime({ dir: tmp(), cleanup, fetch: mail.fetch, env: { REGISTRATION_OPEN: 'true' } });
  await signUpServer(validBody('admin@example.test'));
  const { user } = await signUpServer(validBody('stale@example.test'));
  rt.db.$client.prepare('UPDATE user SET created_at = ? WHERE id = ?').run(Date.now() - 30 * 86400000, user.id);
  rt.db.$client.prepare('UPDATE verification SET expires_at = ? WHERE value = ?').run(Date.now() - 1, user.id);
  const before = rt.db.$client.prepare('SELECT id FROM verification WHERE value = ?').all(user.id);
  const sent = mail.mails.length;
  await expect(signInServer({ email: user.email, password: TEST_PASSWORD })).rejects.toMatchObject({ body: { code: 'EMAIL_NOT_VERIFIED' } });
  expect(mail.mails).toHaveLength(sent);
  expect(rt.db.$client.prepare('SELECT id FROM verification WHERE value = ?').all(user.id)).toEqual(before);
  const { cleanupAuth } = await import('./cleanup');
  expect(cleanupAuth(rt.db, Date.now()).users).toBe(1);
  expect(rt.db.$client.prepare('SELECT id FROM user WHERE id = ?').get(user.id)).toBeUndefined();
});
