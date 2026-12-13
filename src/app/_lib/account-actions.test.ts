import { signUpConfirmed as signUpServer } from '../../../tests/helpers/auth';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import de from '../../../messages/de.json';
import en from '../../../messages/en.json';
import { cookieHeaders, countUsers, startTestRuntime, TEST_PASSWORD, validBody } from '../../../tests/helpers/auth';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { requireUser } from '../../core/auth/context';
import { formScope } from '../../core/auth/form-scope';
import { signInServer } from '../../core/auth/policy';
import { resetSignInLimit } from '../../core/auth/sign-in-limit';
import { createFolder, listFolders } from '../../core/collection/commands';
import { getValueRules } from '../../core/pricing/value-rules';
import { getPriceAlertSettings } from '../../core/pricing/alerts';
import { getMonthlyReport } from '../../core/pricing/monthly-report';

const request = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock('next/headers', () => ({ headers: async () => request.headers }));
const { changePassword, deleteOwnAccount } = await import('./account-actions');

const tmp = useTmpDir();
const cleanup = useCleanup();
const NEW_PASSWORD = `${TEST_PASSWORD}-neu`;
beforeEach(() => { request.headers = new Headers(); });
afterEach(() => { vi.unstubAllEnvs(); resetSignInLimit(); });

const form = (values: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(values)) f.set(k, v); return f; };
const signIn = async (email: string, password = TEST_PASSWORD) => cookieHeaders((await signInServer({ email, password })).headers);
const sessionOf = (headers: Headers) => requireUser(headers).then(ctx => ctx.userId, () => null);

async function setup() {
  const rt = await startTestRuntime({ dir: tmp(), env: { REGISTRATION_OPEN: 'true' }, cleanup });
  const admin = (await signUpServer(validBody('admin@example.test'))).user;
  const user = (await signUpServer(validBody('user@example.test'))).user;
  return { rt, admin, user };
}

test('change password: the current one is checked, the new one works and other sessions end', async () => {
  const { user } = await setup();
  const current = await signIn('user@example.test');
  const other = await signIn('user@example.test');
  request.headers = current;
  const scope = await formScope(user.id);
  expect(await changePassword(scope, form({ currentPassword: 'wrong-password-123', newPassword: NEW_PASSWORD })))
    .toEqual({ ok: false, code: 'INVALID_PASSWORD', field: 'currentPassword' });
  expect(await changePassword(scope, form({ currentPassword: TEST_PASSWORD, newPassword: 'short' })))
    .toEqual({ ok: false, code: 'PASSWORD_TOO_SHORT', field: 'newPassword' });
  expect(await sessionOf(other)).toBe(user.id);
  expect(await changePassword(scope, form({ currentPassword: TEST_PASSWORD, newPassword: NEW_PASSWORD }))).toEqual({ ok: true, data: {} });
  expect(await sessionOf(other)).toBeNull();
  await expect(signIn('user@example.test')).rejects.toMatchObject({ statusCode: 401 });
  expect(await sessionOf(await signIn('user@example.test', NEW_PASSWORD))).toBe(user.id);
});

test('change password without a session: UNAUTHORIZED', async () => {
  const { user } = await setup();
  const scope = await formScope(user.id);
  expect(await changePassword(scope, form({ currentPassword: TEST_PASSWORD, newPassword: NEW_PASSWORD }))).toEqual({ ok: false, code: 'UNAUTHORIZED' });
  await signIn('user@example.test');
});

test('delete account only with the typed word; then the account, its data and its session are gone', async () => {
  const { rt, admin, user } = await setup();
  const cookie = await signIn('user@example.test');
  request.headers = cookie;
  const scope = await formScope(user.id);
  await createFolder({ userId: user.id, role: 'user' }, 'Synthetic');
  await createFolder({ userId: admin.id, role: 'admin' }, 'Admin folder');
  for (const confirm of ['', 'löschen', 'DELETE NOW', 'admin@example.test']) {
    expect(await deleteOwnAccount(scope, form({ confirm, password: TEST_PASSWORD }))).toEqual({ ok: false, code: 'CONFIRM_MISMATCH', field: 'confirm' });
  }
  expect(countUsers(rt.db)).toBe(2);
  expect(await deleteOwnAccount(scope, form({ confirm: ` ${en.settings.dangerWord} `, password: TEST_PASSWORD }))).toEqual({ ok: true, data: {} });
  expect(countUsers(rt.db)).toBe(1);
  expect(await sessionOf(cookie)).toBeNull();
  expect(await listFolders({ userId: user.id, role: 'user' })).toEqual([]);
  expect((await listFolders({ userId: admin.id, role: 'admin' })).map(f => f.name)).toEqual(['Admin folder']);
});

test('the German word works too; the last admin cannot delete the account', async () => {
  const { rt, admin, user } = await setup();
  request.headers = await signIn('admin@example.test');
  expect(await deleteOwnAccount(await formScope(admin.id), form({ confirm: de.settings.dangerWord, password: TEST_PASSWORD }))).toEqual({ ok: false, code: 'LAST_ADMIN' });
  expect(countUsers(rt.db)).toBe(2);
  request.headers = await signIn('user@example.test');
  // Ein Formular, das für ein anderes Konto gerendert wurde, löscht nie das Konto dieser Sitzung.
  expect(await deleteOwnAccount(await formScope(admin.id), form({ confirm: de.settings.dangerWord, password: TEST_PASSWORD }))).toEqual({ ok: false, code: 'ACCOUNT_CHANGED' });
  expect(countUsers(rt.db)).toBe(2);
  expect(await deleteOwnAccount(await formScope(user.id), form({ confirm: de.settings.dangerWord, password: TEST_PASSWORD }))).toEqual({ ok: true, data: {} });
  expect(countUsers(rt.db)).toBe(1);
});

test('delete account without a session: UNAUTHORIZED, nothing deleted', async () => {
  const { rt, user } = await setup();
  const scope = await formScope(user.id);
  expect(await deleteOwnAccount(scope, form({ confirm: en.settings.dangerWord, password: TEST_PASSWORD }))).toEqual({ ok: false, code: 'UNAUTHORIZED' });
  expect(countUsers(rt.db)).toBe(2);
});

// Spec Abschlag §3: Formular der Einstellung über die Action; nur ganze Prozent, der Kern prüft.
test('value rules action saves switch and percents of the own account and refuses bad numbers', async () => {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  await startTestRuntime({ dir: tmp(), env: { REGISTRATION_OPEN: 'true' }, cleanup });
  const { user } = await signUpServer(validBody('rules@example.test'));
  request.headers = cookieHeaders((await signInServer({ email: 'rules@example.test', password: TEST_PASSWORD })).headers);
  const scope = await formScope(user.id);
  const form = (entries: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(entries)) f.set(k, v); return f; };
  const { saveValueRulesAction } = await import('./account-actions');
  expect(await saveValueRulesAction('other-scope', form({ on: 'true', 'condition:EX': '80' }))).toEqual({ ok: false, code: 'ACCOUNT_CHANGED' });
  expect(await saveValueRulesAction(scope, form({ on: 'true', 'condition:EX': '80,5' }))).toMatchObject({ ok: false, code: 'INVALID_PERCENT' });
  expect(await saveValueRulesAction(scope, form({ on: 'true', 'condition:EX': '' }))).toMatchObject({ ok: false, code: 'INVALID_PERCENT' });
  expect(await saveValueRulesAction(scope, form({ on: 'true', 'condition:EX': '80', 'language:de': '50' }))).toEqual({ ok: true, data: {} });
  const rules = await getValueRules({ userId: user.id, role: 'user' });
  expect(rules.on).toBe(true);
  expect(rules.conditions.find(c => c.key === 'EX')!.percent).toBe(80);
  expect(await saveValueRulesAction(scope, form({ on: 'false' }))).toEqual({ ok: true, data: {} });
  expect((await getValueRules({ userId: user.id, role: 'user' })).on).toBe(false);
});

// Spec Preis-Hinweise §1: Schalter, ganze Prozent und Mindestbewegung als Betrag; Fehler am Feld.
test('the price alert setting saves through the wrapper and names the field of a wrong value', async () => {
  const rt = await startTestRuntime({ dir: tmp(), env: { REGISTRATION_OPEN: 'true' }, cleanup }); void rt;
  const { user } = await signUpServer(validBody('alerts@example.test'));
  request.headers = cookieHeaders((await signInServer({ email: 'alerts@example.test', password: TEST_PASSWORD })).headers);
  const scope = await formScope(user.id);
  const form = (entries: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(entries)) f.set(k, v); return f; };
  const { savePriceAlertSettingsAction } = await import('./account-actions');
  const ok = { on: 'true', percent: '25', minMovement: '2,50' };
  expect(await savePriceAlertSettingsAction('other-scope', form(ok))).toEqual({ ok: false, code: 'ACCOUNT_CHANGED' });
  for (const percent of ['', '4', '501', '20,5']) expect(await savePriceAlertSettingsAction(scope, form({ ...ok, percent }))).toMatchObject({ ok: false, code: 'INVALID_ALERT_PERCENT', field: 'percent' });
  for (const minMovement of ['', 'abc', '0', '100000,01']) expect(await savePriceAlertSettingsAction(scope, form({ ...ok, minMovement }))).toMatchObject({ ok: false, code: 'INVALID_ALERT_MIN', field: 'minMovement' });
  expect(await getPriceAlertSettings({ userId: user.id, role: 'user' })).toEqual({ on: false, percent: 20, minMinor: 100 });
  expect(await savePriceAlertSettingsAction(scope, form(ok))).toEqual({ ok: true, data: {} });
  expect(await getPriceAlertSettings({ userId: user.id, role: 'user' })).toEqual({ on: true, percent: 25, minMinor: 250 });
  expect(await savePriceAlertSettingsAction(scope, form({ ...ok, on: 'false' }))).toEqual({ ok: true, data: {} });
  expect((await getPriceAlertSettings({ userId: user.id, role: 'user' })).on).toBe(false);
});

// Spec Monatsbericht §2.1: Schalter über den Wrapper; ohne Mailweg der Instanz lässt er sich nicht einschalten.
test('the monthly report switch saves through the wrapper and needs a mail route to go on', async () => {
  const rt = await startTestRuntime({ dir: tmp(), env: { REGISTRATION_OPEN: 'true' }, cleanup });
  const { user } = await signUpServer(validBody('report@example.test'));
  request.headers = cookieHeaders((await signInServer({ email: 'report@example.test', password: TEST_PASSWORD })).headers);
  const scope = await formScope(user.id);
  const ctx = { userId: user.id, role: 'user' as const };
  const { saveMonthlyReportAction } = await import('./account-actions');
  expect(await saveMonthlyReportAction('other-scope', form({ on: 'true' }))).toEqual({ ok: false, code: 'ACCOUNT_CHANGED' });
  expect(await saveMonthlyReportAction(scope, form({ on: 'true' }))).toEqual({ ok: true, data: {} });
  expect(await getMonthlyReport(ctx)).toEqual({ on: true });
  expect(await saveMonthlyReportAction(scope, form({ on: 'false' }))).toEqual({ ok: true, data: {} });
  expect(await getMonthlyReport(ctx)).toEqual({ on: false });
  const mailer = rt.sendMail; (rt as { sendMail: unknown }).sendMail = null;
  try {
    expect(await saveMonthlyReportAction(scope, form({ on: 'true' }))).toMatchObject({ ok: false, code: 'MAIL_NOT_CONFIGURED' });
    expect(await getMonthlyReport(ctx)).toEqual({ on: false });
  } finally { (rt as { sendMail: unknown }).sendMail = mailer; }
});

// Security-Check TCG-5, Durchgang 2 (#94 Punkt 12): Löschen nur mit dem aktuellen Passwort, gedrosselt wie die Anmeldung.
test('delete account needs the current password; wrong ones count like failed sign-ins and keep the account', async () => {
  const { rt, user } = await setup();
  (await rt.auth.$context).rateLimit.enabled = true;
  const cookie = await signIn('user@example.test');
  request.headers = cookie;
  const scope = await formScope(user.id);
  for (const password of ['', 'falsches-passwort', 'x'.repeat(200)]) {
    expect(await deleteOwnAccount(scope, form({ confirm: en.settings.dangerWord, password }))).toEqual({ ok: false, code: 'INVALID_PASSWORD', field: 'password' });
  }
  expect(countUsers(rt.db)).toBe(2);
  expect(await sessionOf(cookie)).toBe(user.id);
  // Drei Fehlversuche: auch das richtige Passwort wartet jetzt das Fenster ab.
  expect(await deleteOwnAccount(scope, form({ confirm: en.settings.dangerWord, password: TEST_PASSWORD }))).toEqual({ ok: false, code: 'SIGN_IN_LIMIT' });
  expect(countUsers(rt.db)).toBe(2);
});
