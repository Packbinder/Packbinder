import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { getIP } from 'better-auth/api';
import { parseCookies } from 'better-auth/cookies';
import * as z from 'zod';
import type { Auth } from './auth';
import { apiError } from './errors';

// Drosselung der Anmeldung für beide Wege, HTTP (`/api/auth/sign-in/email`) und Server Action (`signInServer`), vor dem Abschnitt
// (Codeprüfung 02.11.2026): Better Auths eigene Grenze greift nur im HTTP-Router, nicht in `auth.api`. Gezählt werden Fehlversuche je
// Clientadresse (Better Auths `getIP`, dieselben Header) und je Konto (E-Mail), mit Better Auths Regel für `/sign-in`: drei je zehn
// Sekunden, je Konto zusätzlich zehn je Stunde gegen Dauerbeschuss (TCG-1). Eingeschaltet wie dessen Grenze (`rateLimit.enabled`, Standard in Produktion). Der Zustand liegt an `globalThis`: Next.js
// bündelt API-Routen und Server Actions in getrennte Modulkopien.
const WINDOW_MS = 10_000; const MAX_FAILURES = 3; const HOUR_MS = 3_600_000; const MAX_HOURLY_FAILURES = 10; const MAX_KEYS = 100_000;
// Issue #90: Noch laufende, ungeprüfte Versuche (sie warten auf den Abschnitt) getrennt und eng begrenzt, damit sie die Schlüssel nicht füllen. Ein Gerät mit
// gültigem Cookie zählt nicht gegen diese Grenze und hat über `MAX_KEYS` hinaus eine eigene Reserve: Wer die Tabelle füllt, sperrt so keinen, der sich schon angemeldet hat.
// Geräteversuche laufen dafür je Konto des Cookies höchstens zu dritt gleichzeitig (Gegenlesen PR #98): Wer viele Cookies seines Kontos sammelt, hält
// trotzdem nur so viele Plätze der Reserve.
const MAX_PENDING = 1_000; const DEVICE_RESERVE = 10_000; const MAX_DEVICE_PENDING_PER_ACCOUNT = 3;
type Failures = Map<string, { count: number; until: number }>;
type Limit = { key: string; windowMs: number; max: number };
const stateKey = Symbol.for('packbinder.auth.sign-in-limit');
const sweepKey = Symbol.for('packbinder.auth.sign-in-limit.sweep');
const pendingKey = Symbol.for('packbinder.auth.sign-in-limit.pending');
const devicePendingKey = Symbol.for('packbinder.auth.sign-in-limit.device-pending');
const processState = globalThis as typeof globalThis & { [stateKey]?: Failures; [sweepKey]?: number; [pendingKey]?: number; [devicePendingKey]?: Map<string, number> };
const failures = () => processState[stateKey] ??= new Map();
const devicePending = () => processState[devicePendingKey] ??= new Map();
/** Nur für Tests: vergisst alle Fehlversuche. */
export function resetSignInLimit(): void { failures().clear(); devicePending().clear(); processState[sweepKey] = 0; processState[pendingKey] = 0; }

// Geräte-Cookie (TCG-1, OWASP „Device Cookies“): Wer die E-Mail kennt, kann die Kontosperre beliebig auslösen. Ein Browser, der sich schon
// angemeldet hat, zählt deshalb auf einen eigenen Zähler je Cookie-Kennung statt aufs Konto. Inhalt: zufällige Kennung, Ablaufzeitpunkt (ein Jahr)
// und HMAC über Konto, Kennung und Ablauf, also ohne Geheimnis nicht zu fälschen oder zu verlängern und für ein anderes Konto wertlos. Überlebt das Abmelden und den Passwortwechsel (das
// Passwort prüft der Versuch ohnehin); je Browser einer, die Anmeldung an einem anderen Konto ersetzt ihn.
export const DEVICE_COOKIE = 'device';
export const DEVICE_COOKIE_MAX_AGE_S = 365 * 24 * 60 * 60;
type AuthContext = Awaited<Auth['$context']>;

// Konto als Hash der normierten E-Mail: fester Platz je Schlüssel, auch bei beliebig langer Eingabe (Gegenlesen PR #78).
const accountHash = (email: string) => createHash('sha256').update(email.trim().toLowerCase()).digest('base64url');
const deviceSignature = (secret: string, account: string, id: string, until: string) => createHmac('sha256', secret).update(`device-cookie:${account}:${id}:${until}`).digest('base64url');
/** Neuer Wert des Geräte-Cookies für dieses Konto; bei jeder erfolgreichen Anmeldung neu. */
export function newDeviceCookie(secret: string, email: string): string {
  const id = randomBytes(16).toString('base64url');
  const until = String(Date.now() + DEVICE_COOKIE_MAX_AGE_S * 1000);
  return `${id}.${until}.${deviceSignature(secret, accountHash(email), id, until)}`;
}
/** Kennung des mitgeschickten Geräte-Cookies, wenn er für genau dieses Konto echt und nicht abgelaufen ist. Alles andere zählt wie kein Cookie. */
function deviceId(context: AuthContext, source: Request | Headers, account: string): string | null {
  // Nicht `'headers' in source`: Next.js' `HeadersAdapter` der Server Action hat selbst ein Feld `headers`.
  const headers = source instanceof Request ? source.headers : source;
  const [id, until, signature, ...rest] = parseCookies(headers.get('cookie') ?? '').get(context.createAuthCookie(DEVICE_COOKIE).name)?.split('.') ?? [];
  if (!id || !until || !signature || rest.length) return null;
  const expected = Buffer.from(deviceSignature(context.secret, account, id, until)); const given = Buffer.from(signature);
  return given.length === expected.length && timingSafeEqual(given, expected) && Number(until) > Date.now() ? id : null;
}
const shortLimit = (key: string): Limit => ({ key, windowMs: WINDOW_MS, max: MAX_FAILURES });
/**
 * Dieselbe Prüfung, mit der Better Auths `/sign-in/email` eine E-Mail vor jedem Datenbankzugriff abweist (`z.email()`, `INVALID_EMAIL`, Issue #90): Was sie
 * nicht besteht, prüft kein Passwort und reserviert deshalb nichts. Genau dieselbe Regel, keine strengere: Was hier durchfiele und dort nicht, liefe ungedrosselt.
 */
const signInEmail = (email: unknown): email is string => typeof email === 'string' && z.email().safeParse(email).success;
function limitsOf(auth: Auth, context: AuthContext, source: Request | Headers, email: unknown): { limits: Limit[]; device: boolean; account: string | null } {
  const ip = getIP(source, auth.options);
  const account = typeof email === 'string' && email.trim() ? accountHash(email) : null;
  const device = account && deviceId(context, source, account);
  const subject = device ? `device|${device}` : account ? `email|${account}` : null;
  return { device: !!device, account, limits: [...(ip ? [shortLimit(`ip|${ip}`)] : []), ...(subject ? [shortLimit(subject), { key: `hour|${subject}`, windowMs: HOUR_MS, max: MAX_HOURLY_FAILURES }] : [])] };
}
const live = (key: string, now: number) => { const entry = failures().get(key); return entry && now < entry.until ? entry : undefined; };
const reached = ({ key, max }: Limit, now: number) => (live(key, now)?.count ?? 0) >= max;
/**
 * Abgelaufene und leere Zähler fallen höchstens einmal je kurzes Fenster weg, jeder nach seinem eigenen Ablauf. Ein Eintrag mit aktivem Fenster und
 * Zähler bleibt immer: Würde eine Flut neuer Schlüssel ihn verdrängen, wäre die Sperre umgangen (Codex-Gegenlesen PR #89). Ist die Obergrenze erreicht,
 * weist `limitSignIn` neue Schlüssel geschlossen ab.
 */
function sweep(now: number): void {
  if (now - (processState[sweepKey] ?? 0) < WINDOW_MS) return;
  const map = failures();
  for (const [key, entry] of map) if (entry.count === 0 || !live(key, now)) map.delete(key);
  processState[sweepKey] = now;
}

/** Hat die Adresse die Grenze schon erreicht? Für den HTTP-Weg vor dem Lesen des Inhalts, zählt nichts (Gegenlesen #83); reserviert wird weiter in `limitSignIn`. */
export async function signInAddressLocked(auth: Auth, source: Request | Headers): Promise<boolean> {
  const context = await auth.$context;
  if (!context.rateLimit.enabled) return false;
  const now = Date.now();
  return limitsOf(auth, context, source, null).limits.some(limit => reached(limit, now));
}

/**
 * Reserviert vor dem Versuch einen Fehlversuch je Adresse und Konto bzw. gültigem Geräte-Cookie (`SIGN_IN_LIMIT`, 429, wenn eines schon die Grenze hat
 * oder für die neuen Schlüssel kein Platz mehr ist) und nimmt ihn zurück, wenn der Versuch kein Fehlversuch war; ein leerer Eintrag verschwindet dann, Eingabefehler
 * und Erfolge hinterlassen also keine Schlüssel: gleichzeitige Versuche kommen so nie gemeinsam an der Grenze vorbei, wie
 * bei Better Auths `decideConsume` (Gegenlesen PR #78). Fehlversuch: 401 aus `auth.api` (Ausnahme) oder `failed(result)`. Ohne
 * eingeschaltete Grenze läuft `run` unverändert.
 */
export async function limitSignIn<T>(auth: Auth, source: Request | Headers, email: unknown, run: () => Promise<T>, failed: (result: T) => boolean): Promise<T> {
  const context = await auth.$context;
  if (!context.rateLimit.enabled) return run();
  const valid = signInEmail(email);
  const { limits, device, account } = limitsOf(auth, context, source, valid ? email : null); const now = Date.now(); const map = failures();
  sweep(now);
  if (limits.some(limit => reached(limit, now))) throw signInLimitError();
  // Keine gültige E-Mail: Better Auth weist den Versuch ohne Passwortprüfung ab (`INVALID_EMAIL`, wie bisher); er belegt weder Schlüssel noch Platz.
  if (!valid) return run();
  // Ohne Cookie: allgemeine Grenze laufender Versuche; mit Cookie: Grenze je Konto des Cookies, nicht die allgemeine.
  const deviceAccount = device ? account! : null; const running = devicePending();
  if (deviceAccount ? (running.get(deviceAccount) ?? 0) >= MAX_DEVICE_PENDING_PER_ACCOUNT : (processState[pendingKey] ?? 0) >= MAX_PENDING) throw signInLimitError();
  // Die Obergrenze gilt genau, auch für die mehreren Schlüssel eines Versuchs; abgelaufene, noch nicht aufgeräumte zählen schon mit.
  if (map.size + limits.filter(({ key }) => !map.has(key)).length > MAX_KEYS + (device ? DEVICE_RESERVE : 0)) throw signInLimitError();
  // Prüfen und Reservieren ohne `await` dazwischen: kein anderer Versuch läuft dazwischen.
  const reserved = limits.map(({ key, windowMs }) => { const entry = live(key, now) ?? { count: 0, until: now + windowMs }; entry.count++; map.set(key, entry); return [key, entry] as const; });
  // Nur genau dieses Objekt entfernen: Ein abgelaufenes kann inzwischen ersetzt sein; solange ein anderer Versuch reserviert hat, bleibt der Zähler über 0.
  const release = () => { for (const [key, entry] of reserved) { if (entry.count > 0) entry.count--; if (entry.count === 0 && map.get(key) === entry) map.delete(key); } };
  if (deviceAccount) running.set(deviceAccount, (running.get(deviceAccount) ?? 0) + 1); else processState[pendingKey] = (processState[pendingKey] ?? 0) + 1;
  const done = () => {
    if (!deviceAccount) { processState[pendingKey]!--; return; }
    const left = (running.get(deviceAccount) ?? 1) - 1; if (left > 0) running.set(deviceAccount, left); else running.delete(deviceAccount);
  };
  let result: T;
  try { result = await run(); } catch (error) { if (!isCredentialError(error)) release(); throw error; } finally { done(); }
  if (!failed(result)) release();
  return result;
}
export const signInLimitError = () => apiError('SIGN_IN_LIMIT');
/** Antwort des HTTP-Wegs bei Sperre, im Format von Better Auths Fehlern. */
export function signInLimitResponse(): Response {
  const error = signInLimitError();
  return Response.json(error.body, { status: error.statusCode });
}
/** Falsche Anmeldedaten (401) aus `auth.api`; andere Fehler (gesperrte Datenbank, Validierung) zählen nicht. */
function isCredentialError(error: unknown): boolean {
  return (error as { statusCode?: unknown } | null)?.statusCode === 401;
}

/** Passkey: Optionen zählen immer; Prüfungen reservieren einen IP-Fehlversuch vor dem Abschnitt. */
export async function limitPasskey<T>(auth: Auth, headers: Headers, options: boolean, run: () => Promise<T>): Promise<T> {
  if (!(await auth.$context).rateLimit.enabled) return run();
  const now = Date.now(); sweep(now);
  const ip = getIP(headers, auth.options) || 'unknown';
  const limits: Limit[] = options ? [
    { key: `passkey-minute|${ip}`, windowMs: 60_000, max: 10 },
    { key: `passkey-hour|${ip}`, windowMs: HOUR_MS, max: 60 },
  ] : [shortLimit(`ip|${ip}`)];
  const map = failures();
  if (limits.some(l => reached(l, now)) || map.size + limits.filter(l => !map.has(l.key)).length > MAX_KEYS) throw signInLimitError();
  const reserved = limits.map(l => { const value = live(l.key, now) ?? { count: 0, until: now + l.windowMs }; value.count++; map.set(l.key, value); return [l.key, value] as const; });
  const result = await run();
  if (!options) for (const [key, value] of reserved) { value.count--; if (!value.count && map.get(key) === value) map.delete(key); }
  return result;
}
