import { randomBytes } from 'node:crypto';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { sql } from 'drizzle-orm';
import type { UserContext } from '../../src/core/auth/types';
import type { Db } from '../../src/core/db/client';
import { readSetupCode } from '../../src/core/auth/setup-code';
import { getRuntime, startRuntime, stopRuntime, type Runtime } from '../../src/core/runtime';

// Je Testlauf neu erzeugt, damit kein Passwort-Literal im Repo steht (gitleaks).
export const TEST_PASSWORD = randomBytes(18).toString('base64url');

export function envFor(dir: string, env: Record<string, string> = {}): Record<string, string> {
  // Kein Paket-Download in Tests (Plan M6 R1): wer ihn prüft, setzt CATALOG_URL auf einen lokalen Server.
  return { DATA_DIR: dir, MIGRATIONS_DIR: resolve('drizzle'), CATALOG_URL: 'off', ...env };
}

// Prozessweite Runtime auf einem Temp-Ordner; nach dem Test wieder gestoppt.
export async function startTestRuntime(opts: {
  dir: string;
  env?: Record<string, string>;
  fetch?: typeof fetch;
  cleanup: (fn: () => unknown) => void;
}): Promise<Runtime> {
  opts.cleanup(stopRuntime);
  return startRuntime(envFor(opts.dir, mailEnv(opts.env)), { fetch: opts.fetch ?? fakeResend().fetch });
}

// Kein echter Resend-Schlüssel: je Lauf erzeugt, nur gegen den Fake-fetch benutzt.
export const TEST_RESEND_KEY = `re_test_${randomBytes(8).toString('hex')}`;
export type SentMail = { from: string; to: string[]; subject: string; text: string };

export function fakeResend(status = 200) {
  const mails: SentMail[] = [];
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    if (status < 300) mails.push(JSON.parse(String(init?.body)) as SentMail);
    return new Response(JSON.stringify(status < 300 ? { id: 'mail' } : { message: 'invalid' }), { status });
  }) as typeof fetch;
  return { fetch: fetchImpl, mails, calls };
}

export function mailEnv(env: Record<string, string> = {}): Record<string, string> {
  return { RESEND_API_KEY: TEST_RESEND_KEY, MAIL_FROM: 'Packbinder <noreply@example.test>', ...env };
}

export function validBody(email: string, extra: Record<string, unknown> = {}) {
  return { email, password: TEST_PASSWORD, name: email.split('@')[0], country: 'DE', locale: 'de' as const, ...extra };
}

/** Kopfzeile `X-Setup-Code` mit dem Einrichtungscode der laufenden Instanz (Spec Erster Start §2); ohne Datei ohne Kopfzeile. */
export function setupCodeHeaders(): Headers {
  const code = readSetupCode(getRuntime().config);
  return new Headers(code ? { 'x-setup-code': code } : {});
}

// Aus Set-Cookie-Antwortheadern einen Cookie-Anfrageheader bauen.
export function cookieHeaders(responseHeaders: Headers): Headers {
  const cookie = responseHeaders.getSetCookie().map(entry => entry.split(';')[0]).join('; ');
  return new Headers({ cookie });
}

export function authRequest(path: string, init: { method?: string; body?: unknown; headers?: Headers } = {}): Request {
  const headers = new Headers(init.headers);
  if (init.body !== undefined) headers.set('content-type', 'application/json');
  headers.set('origin', 'http://localhost:3000');
  return new Request(`http://localhost:3000/api/auth${path}`, {
    method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
}

export function countUsers(db: Db): number {
  return db.get<{ n: number }>(sql`SELECT count(*) AS n FROM user`).n;
}
export function countRole(db: Db, role: 'admin' | 'user'): number {
  return db.get<{ n: number }>(sql`SELECT count(*) AS n FROM user WHERE role = ${role}`).n;
}
export function ctxOf(user: { id: string; role?: string | null }): UserContext {
  return { userId: user.id, role: user.role === 'admin' ? 'admin' : 'user' };
}

// Kindprozess registriert und beendet sich per SIGKILL direkt nach dem user-Insert.
export async function runKillDuringSignUp(dir: string): Promise<[number | null, NodeJS.Signals | null]> {
  const child = fork(resolve('tests/helpers/kill-during-signup.ts'), [dir], {
    execArgv: ['--import', 'tsx'],
    env: { ...process.env, PACKBINDER_TEST_KILL_AFTER_USER_INSERT: '1' },
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
  });
  const [code, signal] = await once(child, 'exit');
  return [code, signal];
}

/** Testkonten sind bestätigt; öffentliche Registrierung wird separat ohne diesen Helfer geprüft. */
export async function signUpConfirmed(body: import('../../src/core/auth/policy').SignUpBody) {
  const { signUpServer } = await import('../../src/core/auth/policy');
  const { getRuntime } = await import('../../src/core/runtime');
  const { APIError } = await import('better-auth/api');
  const result = await signUpServer(body);
  const db = getRuntime().db;
  if (!db.$client.prepare('SELECT 1 FROM user WHERE id = ?').get(result.user.id))
    throw APIError.from('UNPROCESSABLE_ENTITY', { code: 'USER_ALREADY_EXISTS', message: 'USER_ALREADY_EXISTS' });
  db.$client.prepare('UPDATE user SET email_verified = 1 WHERE id = ?').run(result.user.id);
  db.$client.prepare("DELETE FROM verification WHERE value = ? AND identifier LIKE 'verify-email:%'").run(result.user.id);
  return { ...result, user: { ...result.user, emailVerified: true } };
}
