import { signUpConfirmed as signUpServer } from '../../../tests/helpers/auth';
import { globSync, readFileSync } from 'node:fs';
import { APIError } from 'better-auth/api';
import { BASE_ERROR_CODES } from 'better-auth';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import de from '../../../messages/de.json';
import en from '../../../messages/en.json';
import { cookieHeaders, startTestRuntime, validBody } from '../../../tests/helpers/auth';
import { useTmpDir } from '../../../tests/helpers/tmp';
import { formScope } from '../../core/auth/form-scope';
import { signInServer } from '../../core/auth/policy';
import { AUTH_FLOW_CODES, ERROR_DETAILS, ERROR_FIELDS, WRAPPER_CODES, toFailure } from './errors';

const request = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock('next/headers', () => ({ headers: async () => request.headers }));
const { adminAction, publicAction, userAction } = await import('./action');

const tmp = useTmpDir();
const cleanups: (() => unknown)[] = [];
beforeEach(() => { request.headers = new Headers(); });
afterEach(async () => { for (const fn of cleanups.splice(0).reverse()) await fn(); });

// Alle Codes, die der Kern werfen kann: fail('X'), apiError('X'), error('X') und `code: 'X'` in Fehlerobjekten.
function coreCodes(): string[] {
  const files = globSync('src/core/**/*.ts').filter(p => !/\.test\.ts$/.test(p));
  const codes = new Set<string>();
  for (const file of files) {
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(/\b(?:fail|apiError|error)\(\s*'([A-Z][A-Z0-9_]+)'/g)) codes.add(m[1]);
    for (const m of src.matchAll(/\bcode:\s*'([A-Z][A-Z0-9_]+)'/g)) codes.add(m[1]);
  }
  for (const m of readFileSync('src/core/auth/errors.ts', 'utf8').matchAll(/^\s+([A-Z][A-Z0-9_]+): \[/gm)) codes.add(m[1]);
  return [...codes].sort();
}
// Grenzen-Tabelle aus Detailplan M4 (Eingaben, Grenzen, Fehler), wörtlich.
const M4_LIMIT_CODES = ['INVALID_QUANTITY', 'INVALID_PRICE', 'INVALID_DATE', 'INVALID_NAME', 'INVALID_NOTE', 'INVALID_URL',
  'INVALID_VARIANT', 'INVALID_CONDITION', 'INVALID_LANGUAGE', 'INVALID_CATEGORY', 'UNKNOWN_GAME', 'NOT_FOUND', 'FOLDER_EXISTS',
  'ACCOUNT_NOT_EMPTY', 'ALREADY_RESTORED', 'NOT_ELIGIBLE', 'IDENTITY_TAKEN', 'PACKAGE_OLDER', 'PACKAGE_IMPORTING', 'TOO_LARGE',
  'RATE_LIMITED', 'DB_BUSY'];

test('the collector finds the codes of the core, including auth codes', () => {
  const codes = coreCodes();
  for (const code of ['INVALID_QUANTITY', 'IDENTITY_TAKEN', 'INVALID_EXPORT', 'REGISTRATION_CLOSED', 'LAST_ADMIN', 'DB_BUSY', 'PASSWORD_TOO_SHORT']) expect(codes).toContain(code);
});
test('every code has a message in German and English', () => {
  const all = [...new Set([...coreCodes(), ...M4_LIMIT_CODES, ...AUTH_FLOW_CODES, ...WRAPPER_CODES])].sort();
  const missing = (messages: { errors: Record<string, string> }) => all.filter(code => !messages.errors[code]?.trim());
  expect(missing(de)).toEqual([]);
  expect(missing(en)).toEqual([]);
  expect(de.errors.unknown && en.errors.unknown).toBeTruthy();
});
test('Better Auth codes in the flows exist in Better Auth', () => {
  for (const code of AUTH_FLOW_CODES) expect(Object.keys(BASE_ERROR_CODES)).toContain(code);
  for (const code of ['INVALID_EMAIL_OR_PASSWORD', 'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL']) expect(AUTH_FLOW_CODES).toContain(code);
});
test('fields and details only name known codes', () => {
  for (const code of [...Object.keys(ERROR_FIELDS), ...Object.keys(ERROR_DETAILS)]) expect(de.errors).toHaveProperty(code);
  expect(ERROR_FIELDS.INVALID_QUANTITY).toBe('quantity');
  expect(ERROR_DETAILS).toEqual({ IDENTITY_TAKEN: ['itemId'], PACKAGE_OLDER: ['games'] });
});

test('details come only from the allow-list, never the message', () => {
  const failure = toFailure(new APIError('CONFLICT', { code: 'IDENTITY_TAKEN', message: 'interner Text', itemId: 'it_1', secret: 'x' }));
  expect(failure).toEqual({ ok: false, code: 'IDENTITY_TAKEN', details: { itemId: 'it_1' } });
  expect(toFailure(new APIError('CONFLICT', { code: 'PACKAGE_OLDER', message: 'm', games: ['a'] }))).toEqual({ ok: false, code: 'PACKAGE_OLDER', details: { games: ['a'] } });
  expect(toFailure(new APIError('CONFLICT', { code: 'FOLDER_EXISTS', message: 'm', itemId: 'x' }))).toEqual({ ok: false, code: 'FOLDER_EXISTS', field: 'name' });
});
test('field comes from the code table', () => {
  expect(toFailure(new APIError('BAD_REQUEST', { code: 'INVALID_QUANTITY', message: 'INVALID_QUANTITY' }))).toEqual({ ok: false, code: 'INVALID_QUANTITY', field: 'quantity' });
});
test('unknown errors become unknown, without text or stack', () => {
  const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
  const failure = toFailure(new Error('SQLITE_CORRUPT at /data/packbinder.sqlite'));
  expect(failure).toEqual({ ok: false, code: 'unknown' });
  expect(JSON.stringify(failure)).not.toMatch(/SQLITE|data|stack/);
  expect(toFailure(new APIError('BAD_REQUEST', { code: 'lower case', message: 'm' }))).toEqual({ ok: false, code: 'unknown' });
  spy.mockRestore();
});
test('a busy database is DB_BUSY', () => {
  expect(toFailure(Object.assign(new Error('database is locked'), { code: 'SQLITE_BUSY' }))).toEqual({ ok: false, code: 'DB_BUSY' });
});

test('a user action without a session is UNAUTHORIZED and does not run', async () => {
  await startTestRuntime({ dir: tmp(), cleanup: fn => cleanups.push(fn) });
  const run = vi.fn(async () => 1);
  expect(await userAction(run)('scope')).toEqual({ ok: false, code: 'UNAUTHORIZED' });
  expect(run).not.toHaveBeenCalled();
});
test('a user action gets the context from the session; admin actions need the role', async () => {
  await startTestRuntime({ dir: tmp(), env: { REGISTRATION_OPEN: 'true' }, cleanup: fn => cleanups.push(fn) });
  await signUpServer(validBody('admin@example.test'));
  const user = await signUpServer(validBody('user@example.test'));
  const { headers } = await signInServer({ email: 'user@example.test', password: validBody('x@y.z').password });
  request.headers = cookieHeaders(headers);
  const scope = await formScope(user.user.id);
  const result = await userAction(async (ctx, n: number) => ({ role: ctx.role, n }))(scope, 2);
  expect(result).toEqual({ ok: true, data: { role: 'user', n: 2 } });
  expect(await adminAction(async () => 1)(scope)).toEqual({ ok: false, code: 'FORBIDDEN' });
});
// Nachbesserung PR #38 (high): Ein Formular, das für ein anderes Konto gerendert wurde, schreibt nie in das Konto der
// aktuellen Sitzung. Jede Action mit Nutzerkontext prüft die Kontokennung vor dem Kern; ohne Kennung wird abgewiesen.
test('a user or admin action with the scope of another account, or without a scope, is ACCOUNT_CHANGED and does not run', async () => {
  await startTestRuntime({ dir: tmp(), env: { REGISTRATION_OPEN: 'true' }, cleanup: fn => cleanups.push(fn) });
  const admin = await signUpServer(validBody('admin@example.test'));
  const other = await signUpServer(validBody('user@example.test'));
  const { headers } = await signInServer({ email: 'admin@example.test', password: validBody('x@y.z').password });
  request.headers = cookieHeaders(headers);
  const run = vi.fn(async () => 1);
  const foreign = await formScope(other.user.id);
  for (const action of [userAction(run), adminAction(run)]) {
    expect(await action(foreign)).toEqual({ ok: false, code: 'ACCOUNT_CHANGED' });
    expect(await (action as (...args: unknown[]) => Promise<unknown>)()).toEqual({ ok: false, code: 'ACCOUNT_CHANGED' });
    expect(await (action as (...args: unknown[]) => Promise<unknown>)(42)).toEqual({ ok: false, code: 'ACCOUNT_CHANGED' });
  }
  expect(run).not.toHaveBeenCalled();
  expect(await userAction(run)(await formScope(admin.user.id))).toEqual({ ok: true, data: 1 });
});
test('a public action runs without a session and maps errors the same way', async () => {
  await startTestRuntime({ dir: tmp(), cleanup: fn => cleanups.push(fn) });
  expect(await publicAction(async (a: number) => a + 1)(1)).toEqual({ ok: true, data: 2 });
  expect(await publicAction(async () => { throw new APIError('BAD_REQUEST', { code: 'PASSWORD_TOO_SHORT', message: 'Password too short' }); })())
    .toEqual({ ok: false, code: 'PASSWORD_TOO_SHORT', field: 'password' });
});
test('publicAction is used only for sign-in and registration', () => {
  const users = globSync('src/app/**/*.{ts,tsx}').filter(p => !/\.test\.tsx?$/.test(p) && !p.endsWith('_lib/action.ts'))
    .filter(p => /\bpublicAction\b/.test(readFileSync(p, 'utf8')));
  expect(users.every(p => p.endsWith('_lib/auth-actions.ts'))).toBe(true);
  const src = users.length ? readFileSync(users[0], 'utf8') : '';
  expect(src).toContain('export async function register(');
  expect([...src.matchAll(/export const (\w+) = publicAction/g)].map(m => m[1]).sort()).toEqual(users.length ? ['passkeyOptions', 'signIn', 'signInPasskey'] : []);
});
test('an APIError from another module copy is still recognised by its shape', () => {
  const foreign = Object.assign(new Error('Invalid email or password'), { name: 'APIError', body: { code: 'INVALID_EMAIL_OR_PASSWORD', message: 'x' } });
  expect(toFailure(foreign)).toEqual({ ok: false, code: 'INVALID_EMAIL_OR_PASSWORD' });
});
test('null and undefined become unknown instead of throwing', () => {
  const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
  expect(toFailure(null)).toEqual({ ok: false, code: 'unknown' });
  expect(toFailure(undefined)).toEqual({ ok: false, code: 'unknown' });
  spy.mockRestore();
});
test('every Better Auth error code is part of the flow codes (derived, not hand-written)', () => {
  expect([...AUTH_FLOW_CODES].sort()).toEqual(Object.keys(BASE_ERROR_CODES).sort());
  expect(AUTH_FLOW_CODES).toContain('FAILED_TO_CREATE_SESSION');
});
