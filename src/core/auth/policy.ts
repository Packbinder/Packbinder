import { APIError } from 'better-auth/api';
import { mailConfigured, type Config } from '../config';
import type { Db } from '../db/client';
import { getRuntime } from '../runtime';
import { assertAdmin } from './admin';
import { currentStore, withCritical, type CriticalStore } from './critical';
import { fail } from '../collection/rules';
import { apiError } from './errors';
import { checkSetupCode, consumeSetupCode } from './setup-code';
import { limitSignIn } from './sign-in-limit';
import type { UserContext } from './types';

export const registrationMailReady = (config: Config): boolean => mailConfigured(config);

const REGISTRATION_KEY = 'registration_open';
const LIMIT_KEY = 'registration_limit';

export function registrationLimit(db: Db): number | null {
  const row = db.$client.prepare('SELECT value FROM instance_meta WHERE key = ?').get(LIMIT_KEY) as { value: string } | undefined;
  return row ? Number(row.value) : null;
}

export async function setRegistrationLimit(ctx: UserContext, limit: number | null): Promise<void> {
  const { db } = getRuntime();
  db.$client.transaction(() => {
    assertAdmin(db, ctx);
    if (limit !== null && (!Number.isSafeInteger(limit) || limit < 1)) fail('INVALID_NUMBER');
    if (limit === null) db.$client.prepare('DELETE FROM instance_meta WHERE key = ?').run(LIMIT_KEY);
    else db.$client.prepare('INSERT INTO instance_meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(LIMIT_KEY, String(limit));
  }).immediate();
}

export async function isRegistrationOpen(db: Db, config: Config): Promise<boolean> {
  if (!registrationMailReady(config)) return false;
  const limit = registrationLimit(db);
  if (limit !== null && (db.$client.prepare('SELECT count(*) AS n FROM user').get() as { n: number }).n >= limit) return false;
  const row = db.$client.prepare('SELECT value FROM instance_meta WHERE key = ?').get(REGISTRATION_KEY) as { value: string } | undefined;
  return row ? row.value === 'true' : config.registrationOpen;
}

export async function setRegistrationOpen(ctx: UserContext, open: boolean): Promise<void> {
  const { db } = getRuntime();
  db.$client.transaction(() => {
    assertAdmin(db, ctx);
    setRegistrationOpenSync(db, open);
  }).immediate();
}
/** Innerhalb einer laufenden synchronen Admin-Transaktion (Ersteinrichtung). */
export function setRegistrationOpenSync(db: Db, open: boolean): void {
  if (open && !registrationMailReady(getRuntime().config)) throw apiError('MAIL_REQUIRED');
  db.$client.prepare('INSERT INTO instance_meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value')
    .run(REGISTRATION_KEY, String(open));
}

/** Öffentliche Lesefunktion: Zeigt die Oberfläche das Formular? Auf einer leeren Instanz immer (Erstkonto wird Admin). */
export async function registrationState(): Promise<{ open: boolean; firstAccount: boolean }> {
  const { db, config } = getRuntime();
  const firstAccount = (db.$client.prepare('SELECT count(*) AS n FROM user').get() as { n: number }).n === 0;
  return { open: firstAccount || await isRegistrationOpen(db, config), firstAccount };
}

// Hooks für createAuth: Registrierung nur im Abschnitt, mit Regeln und erstem Admin.
export function registrationHooks(db: Db, config: Config) {
  const refuseIfClosed = async () => {
    const users = (db.$client.prepare('SELECT count(*) AS n FROM user').get() as { n: number }).n;
    if (users > 0 && !(await isRegistrationOpen(db, config))) throw apiError('REGISTRATION_CLOSED');
  };
  // Spec Erster Start §2: öffentlicher Weg auf leerer Instanz nur mit dem Einrichtungscode aus `DATA_DIR/setup-code`.
  const refuseWithoutSetupCode = (publicWay: boolean, setupCode: string | null | undefined) => {
    if (!publicWay) return;
    const users = (db.$client.prepare('SELECT count(*) AS n FROM user').get() as { n: number }).n;
    if (users === 0 && !checkSetupCode(config, setupCode)) throw apiError('SETUP_CODE_INVALID');
  };
  const refuseIfHourFull = () => {
    const lastHour = (db.$client.prepare('SELECT count(*) AS n FROM user WHERE created_at > ?').get(Date.now() - 3_600_000) as { n: number }).n;
    if (lastHour >= config.signupLimitPerHour) throw apiError('SIGNUP_LIMIT');
  };
  return {
    refuseIfClosed,
    refuseIfHourFull,
    refuseWithoutSetupCode,
    before: async () => {
      const store = currentStore();
      if (!store) throw apiError('FORBIDDEN');
      refuseWithoutSetupCode(store.public, store.setupCode);
      await refuseIfClosed();
      refuseIfHourFull();
    },
    after: async (userId: string) => {
      const store = currentStore();
      if (store) store.createdUserId = userId;
      db.$client.transaction(() => {
        const admins = (db.$client.prepare("SELECT count(*) AS n FROM user WHERE role = 'admin'").get() as { n: number }).n;
        if (admins === 0) db.$client.prepare("UPDATE user SET role = 'admin' WHERE id = ?").run(userId);
      }).immediate();
    },
  };
}

export type SignUpWay = { public?: boolean; setupCode?: string | null };

// Kompensationszustand und Weg je Registrierungsversuch: ein früherer Erfolg im selben Abschnitt bleibt unberührt.
async function attempt<T>(store: CriticalStore, way: SignUpWay, run: () => Promise<T>): Promise<T> {
  const previous = { createdUserId: store.createdUserId, public: store.public, setupCode: store.setupCode };
  Object.assign(store, { createdUserId: null, public: way.public === true, setupCode: way.setupCode ?? null });
  try {
    return await run();
  } finally {
    Object.assign(store, previous);
  }
}

// Erst nach der vollständig gelungenen Registrierung, noch im Abschnitt; nie im Hook `after` und nie nach `compensate` (Spec Erster Start §2).
function consumeAfterSuccess(store: CriticalStore) {
  if (store.createdUserId) consumeSetupCode(getRuntime().config);
}

/**
 * Better Auth beantwortet einen Fehler aus dem Hook `user.create.before` mit einer Schein-Registrierung ohne Konto. Auf leerer Instanz verweigert
 * der Hook den öffentlichen Weg nur wegen des Einrichtungscodes (Datei nach der Vorprüfung gelöscht oder ungültig): dann der Fehler statt Erfolg.
 * Mit Konten bleibt die Schein-Antwort, sie verrät nicht, ob es eine Adresse gibt (TCG-1).
 */
function refuseWithoutAccount(db: Db, store: CriticalStore, way: SignUpWay) {
  if (store.createdUserId || way.public !== true) return;
  if ((db.$client.prepare('SELECT count(*) AS n FROM user').get() as { n: number }).n === 0) throw apiError('SETUP_CODE_INVALID');
}

function compensate(db: Db, store: CriticalStore) {
  const userId = store.createdUserId;
  if (!userId) return;
  db.$client.transaction(() => {
    db.$client.prepare('DELETE FROM session WHERE user_id = ?').run(userId);
    db.$client.prepare('DELETE FROM account WHERE user_id = ?').run(userId);
    db.$client.prepare('DELETE FROM user WHERE id = ?').run(userId);
  }).immediate();
  store.createdUserId = null;
}

function roleOf(db: Db, userId: string): 'admin' | 'user' {
  const row = db.$client.prepare('SELECT role FROM user WHERE id = ?').get(userId) as { role: string } | undefined;
  return row?.role === 'admin' ? 'admin' : 'user';
}

/**
 * #105: Better Auth hasht das Passwort, bevor der Hook `before` die Grenzen prüft. Geschlossen und volle Stundengrenze weist deshalb schon diese
 * Vorprüfung vor dem Abschnitt ab, und höchstens 20 Registrierungen warten zugleich auf den Abschnitt; darüber derselbe Code wie bei voller
 * Stundengrenze. Verbindlich bleibt die Prüfung im Abschnitt (Hook). Zähler an `globalThis` wie beim Abschnitt (getrennte Bündel von Next.js).
 */
const SIGNUP_WAITING_MAX = 20;
const waitingKey = Symbol.for('packbinder.auth.signup-waiting');
const signUpState = globalThis as typeof globalThis & { [waitingKey]?: number };
async function admitSignUp(way: SignUpWay): Promise<() => void> {
  const { db, config } = getRuntime();
  const rules = registrationHooks(db, config);
  rules.refuseWithoutSetupCode(way.public === true, way.setupCode);
  await rules.refuseIfClosed(); rules.refuseIfHourFull();
  if ((signUpState[waitingKey] ?? 0) >= SIGNUP_WAITING_MAX) throw apiError('SIGNUP_LIMIT');
  signUpState[waitingKey] = (signUpState[waitingKey] ?? 0) + 1;
  let released = false;
  return () => { if (!released) { released = true; signUpState[waitingKey]!--; } };
}

export type SignUpBody = { email: string; password: string; name: string; country: string; locale?: 'de' | 'en' };

// Server-Weg der Registrierung: im Abschnitt, mit Kompensation und frisch gelesener Rolle. Die Server Action `register` ist öffentlich
// (`way.public`, mit Einrichtungscode); Tests, Proben und Testdaten rufen ohne `way` auf.
export async function signUpServer(body: SignUpBody, way: SignUpWay = {}) {
  const { auth, db } = getRuntime();
  const release = await admitSignUp(way);
  return withCritical(store => attempt(store, way, async () => {
    let result;
    try {
      result = await auth.api.signUpEmail({ body });
    } catch (error) {
      compensate(db, store);
      throw error;
    }
    refuseWithoutAccount(db, store, way);
    consumeAfterSuccess(store);
    return { ...result, user: { ...result.user, role: roleOf(db, result.user.id) } };
  })).finally(release);
}

// Server-Weg der Anmeldung: im selben Abschnitt wie jeder Passwortwechsel. `headers` der Anfrage (Clientadresse) für die Drosselung,
// die vor dem Abschnitt greift wie beim HTTP-Weg (`sign-in-limit.ts`).
export async function signInServer(body: { email: string; password: string }, headers: Headers = new Headers()) {
  const { auth } = getRuntime();
  return limitSignIn(auth, headers, body.email, () => withCritical(() => auth.api.signInEmail({ body, returnHeaders: true })), () => false);
}

// Eigenes Passwort ändern (Plan M5, C1): im selben Abschnitt wie die Anmeldung; andere Sitzungen enden immer (Hook). Das aktuelle Passwort prüft
// Better Auth über dieselbe Drosselung wie die Anmeldung, mit der E-Mail der Sitzung (#105, wie `deleteOwnAccountWithPassword`); ein falsches zählt als Fehlversuch.
export async function changePasswordServer(headers: Headers, body: { currentPassword: string; newPassword: string }) {
  const { auth } = getRuntime();
  const email = (await auth.api.getSession({ headers }))?.user.email;
  const outcome = await limitSignIn(auth, headers, email, () => withCritical(() => auth.api.changePassword({ body: { ...body, revokeOtherSessions: true }, headers })
    .then(result => ({ result }), (error: unknown) => { if (wrongPassword(error)) return { wrong: error }; throw error; })), o => 'wrong' in o);
  if ('wrong' in outcome) throw outcome.wrong;
  return outcome.result;
}
/** Better Auths Antwort auf ein falsches aktuelles Passwort (400, `INVALID_PASSWORD`); für Server- und HTTP-Weg. */
export function wrongPassword(error: unknown): boolean {
  return error instanceof APIError && (error.body as { code?: unknown } | undefined)?.code === 'INVALID_PASSWORD';
}

/** Antwort im Format von Better Auths Fehlern für einen Fehler vor dem Abschnitt; andere Ausnahmen laufen weiter. */
function errorResponse(error: unknown): Response {
  if (!(error instanceof APIError)) throw error;
  return Response.json(error.body, { status: error.statusCode });
}

// HTTP-Weg: Better Auth meldet Fehler als Response, nicht als Ausnahme. Immer öffentlich; der Einrichtungscode kommt als Kopfzeile
// `X-Setup-Code`, der Inhalt bleibt für Better Auth unverändert.
export async function signUpRequest(req: Request): Promise<Response> {
  const { auth, db } = getRuntime();
  const way: SignUpWay = { public: true, setupCode: req.headers.get('x-setup-code') };
  let release: () => void;
  try { release = await admitSignUp(way); } catch (error) { return errorResponse(error); }
  return withCritical(store => attempt(store, way, async () => {
    let res: Response;
    try {
      res = await auth.handler(req.clone());
    } catch (error) {
      compensate(db, store);
      throw error;
    }
    if (res.status >= 400) {
      compensate(db, store);
      return res;
    }
    try { refuseWithoutAccount(db, store, way); } catch (error) { return errorResponse(error); }
    consumeAfterSuccess(store);
    const body = await res.json() as { user?: { id: string } };
    const first = store.createdUserId && body.user && roleOf(db, body.user.id) === 'admin';
    const headers = new Headers(res.headers);
    headers.delete('content-length');
    if (first) {
      const type = req.headers.get('content-type') ?? '';
      const input = type.includes('application/x-www-form-urlencoded') ? Object.fromEntries(await req.clone().formData()) : await req.clone().json() as { email: string; password: string };
      const signed = await signInServer(input as { email: string; password: string }, req.headers);
      for (const cookie of signed.headers.getSetCookie()) headers.append('set-cookie', cookie);
    }
    return Response.json({ ok: true }, { status: 200, headers });
  })).finally(release);
}
