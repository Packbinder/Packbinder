import { isDatabaseBusy } from '../../../../core/db/errors';
import { withCritical } from '../../../../core/auth/critical';
import { AUTH_HTTP_ENDPOINTS } from '../../../../core/auth/auth';
import { signUpRequest } from '../../../../core/auth/policy';
import { limitSignIn, signInAddressLocked, signInLimitResponse } from '../../../../core/auth/sign-in-limit';
import { getRuntime } from '../../../../core/runtime';
import { readLimited } from '../../../_lib/upload';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_MAILER = 'Kein Mailversand eingerichtet: Bitte den Admin, ein neues Passwort zu setzen.';
// Anmeldung und jeder Passwortwechsel laufen nacheinander im prozessweiten Abschnitt.
const CRITICAL = new Set(['/api/auth/sign-in/email', '/api/auth/reset-password', '/api/auth/change-password']);
// Größter Inhalt dieser Route: E-Mail, Passwort (höchstens 128 Zeichen, im JSON bis zu sechsfach maskiert), Name, Land, Sprache, Rücksprung-Adresse, Felder von Better Auth.
const AUTH_BODY_MAX_BYTES = 8 * 1024;
// Lesefrist für diesen Inhalt: ein stillstehender Strom hält die Anfrage höchstens so lange (Nachprüfung #83).
const AUTH_BODY_TIMEOUT_MS = 10_000;
const TOO_LARGE = () => Object.assign(new Error('TOO_LARGE'), { body: { code: 'TOO_LARGE' } });

/** Liest den Inhalt bis zur Grenze und gibt ihn als eigene Anfrage weiter; Better Auth bekommt nie den ungelesenen Strom. Darüber bricht das Lesen ab, auch ohne oder mit falschem `Content-Length`. */
async function bounded(req: Request): Promise<Request> {
  const declared = req.headers.get('content-length');
  if (declared !== null && !(Number(declared) <= AUTH_BODY_MAX_BYTES)) throw TOO_LARGE();
  const body = await readLimited(req.body, AUTH_BODY_MAX_BYTES, { timeoutMs: AUTH_BODY_TIMEOUT_MS });
  return new Request(req.url, { method: req.method, headers: req.headers, signal: req.signal, ...(body.byteLength ? { body: body as BodyInit } : {}) });
}

function endpoint(req: Request): string {
  return new URL(req.url).pathname.replace(/\/{2,}/g, '/').replace(/\/+$/, '');
}

/** Nur die Endpunkte der Erlaubt-Liste mit ihrer Methode (Issue 104); jeder andere Pfad, auch mit Parameter oder doppeltem Schrägstrich, endet hier. */
function allowed(path: string, method: 'GET' | 'POST'): boolean {
  return path.startsWith('/api/auth/') && AUTH_HTTP_ENDPOINTS[path.slice('/api/auth'.length)] === method;
}
const NOT_FOUND = () => new Response('Not Found', { status: 404 });

// Kein Zugriff auf die Runtime beim Modulimport: der Build lädt diese Datei, ohne Packbinder zu starten.
export async function GET(req: Request): Promise<Response> {
  if (!allowed(endpoint(req), 'GET')) return NOT_FOUND();
  return getRuntime().auth.handler(req);
}

/** Sperre der Drosselung als Antwort; andere Fehler laufen weiter. */
function limited(error: unknown): Response {
  if ((error as { body?: { code?: unknown } }).body?.code === 'SIGN_IN_LIMIT') return signInLimitResponse();
  throw error;
}

async function post(original: Request): Promise<Response> {
  const { auth, sendMail } = getRuntime();
  const path = endpoint(original);
  if (!allowed(path, 'POST')) return NOT_FOUND();
  // Ohne Mailer dieselbe Antwort für bekannte und unbekannte Adressen.
  if (path === '/api/auth/request-password-reset' && !sendMail) return Response.json({ message: NO_MAILER });
  const signIn = path === '/api/auth/sign-in/email';
  const type = (original.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  const form = type === 'application/x-www-form-urlencoded';
  if (signIn) {
    if (!form && !/^application\/([a-z0-9.+-]*\+)?json$/.test(type)) return Response.json({ code: 'UNSUPPORTED_MEDIA_TYPE' }, { status: 415 });
    // Eine gesperrte Adresse kostet keinen gelesenen Inhalt; die Grenze je Konto braucht die E-Mail und greift unten.
    if (await signInAddressLocked(auth, original)) return signInLimitResponse();
  }
  const req = await bounded(original);
  // Registrierung nur im Abschnitt; Better Auths Hooks weisen jeden anderen Weg ab.
  if (path === '/api/auth/sign-up/email') return signUpRequest(req);
  // Anmeldung: dieselbe Drosselung wie die Server Action, vor dem Abschnitt (`sign-in-limit.ts`).
  if (signIn) {
    // Better Auth nimmt hier JSON und Formulardaten; die E-Mail für die Drosselung je Konto aus beidem, anderes gar nicht. Gezählt wird
    // dasselbe Konto, das Better Auth prüft: im JSON gewinnt auf beiden Seiten der letzte Schlüssel; Formulardaten ohne genau eine
    // E-Mail gehen gar nicht weiter (Nachprüfung PR #78: der erste Wert wurde gezählt, der letzte geprüft). `clone()` nur auf dem begrenzten Inhalt.
    const emails = form ? await req.clone().formData().then(data => data.getAll('email'), () => []) : [];
    if (form && emails.length !== 1) return Response.json({ code: 'BAD_REQUEST' }, { status: 400 });
    const email = form ? emails[0] : await req.clone().json().then((body: { email?: unknown } | null) => body?.email, () => undefined);
    return limitSignIn(auth, req, email, () => withCritical(() => auth.handler(req)), res => res.status === 401).catch(limited);
  }
  // Passwortwechsel: das aktuelle Passwort über dieselbe Drosselung wie die Anmeldung, mit der E-Mail der Sitzung (Issue 105, wie `changePasswordServer`).
  if (path === '/api/auth/change-password') {
    const email = (await auth.api.getSession({ headers: req.headers }))?.user.email;
    return limitSignIn(auth, req, email, () => withCritical(async () => {
      const res = await auth.handler(req);
      const wrong = res.status === 400 && await res.clone().json().then((body: { code?: unknown } | null) => body?.code === 'INVALID_PASSWORD', () => false);
      return { res, wrong };
    }), outcome => outcome.wrong).then(outcome => outcome.res, limited);
  }
  if (CRITICAL.has(path)) return withCritical(() => auth.handler(req));
  return auth.handler(req);
}

export async function POST(req: Request): Promise<Response> {
  try { return await post(req); }
  catch (error) {
    if (isDatabaseBusy(error)) return Response.json({ code: 'DB_BUSY' }, { status: 503 });
    const code = (error as { body?: { code?: unknown } }).body?.code;
    if (code === 'TOO_LARGE') return Response.json({ code }, { status: 413 });
    if (code === 'REQUEST_TIMEOUT') return Response.json({ code }, { status: 408 });
    throw error;
  }
}
