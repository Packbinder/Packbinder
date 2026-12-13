import { randomBytes } from 'node:crypto';
import { mkdir, open, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { APIError } from 'better-auth/api';
import { requireUser, type UserContext } from '@/core/auth/context';
import { formScope } from '@/core/auth/form-scope';
import { fail } from '@/core/collection/rules';
import { freeBytes } from '@/core/images/store';
import { getRuntime } from '@/core/runtime';
import { toFailure } from './errors';
import { SCOPE_HEADER } from './scope-header';

export { SCOPE_HEADER };

/**
 * Upload-Vertrag (Plan M5, Global Constraints) für Route-Handler, die Daten annehmen. Reihenfolge: Sitzung, Herkunft
 * (`Origin` gleich `BASE_URL`, Schutz gegen CSRF), Kontokennung der Seite (`SCOPE_HEADER`, sonst `ACCOUNT_CHANGED` wie bei
 * Server Actions), Content-Type, Byte-Grenze; erst danach liest der Handler den Inhalt.
 */
export type UploadRule = {
  /** `requireUser` oder `requireAdmin`. */
  auth?: (headers: Headers) => Promise<UserContext>;
  /** Erwarteter Medientyp ohne Parameter, z. B. `application/json`. */
  type: string;
  maxBytes: number;
  /** Prüfung je Konto nach Sitzung, Herkunft, Kontokennung und Typ, vor dem Lesen; weist mit einem Fehler ab. */
  precheck?: (ctx: UserContext) => void;
  /** Code für einen falschen Content-Type (HTTP 415), aus den Codes des Handlers. */
  invalidCode: string;
  /** Nur `readUploadToFile`: so viel Platz muss auf dem Datenträger frei bleiben, geprüft vor dem Schreiben und je 16 MiB; sonst 507 `LOW_SPACE` (Issue 100). */
  minFreeBytes?: number;
  /** Nur `readUploadToFile`: Gesamtfrist des Uploads; danach 408 wie beim Stillstand (Issue 100). */
  deadlineMs?: number;
};

export const reject = (status: 'FORBIDDEN' | 'CONFLICT' | 'PAYLOAD_TOO_LARGE' | 'UNSUPPORTED_MEDIA_TYPE', code: string): never => {
  throw new APIError(status, { code, message: code });
};

/** Stillstandsfrist beim Lesen eines Uploads: so lange darf zwischen zwei Teilen nichts kommen, dann 408 (Security-Check TCG-5). */
export const UPLOAD_IDLE_MS = 30_000;
export async function readUpload(req: Request, rule: UploadRule): Promise<{ ctx: UserContext; body: Uint8Array }> {
  const ctx = await checkUpload(req, rule);
  return { ctx, body: await readLimited(req.body, rule.maxBytes, { idleMs: UPLOAD_IDLE_MS }) };
}

/**
 * Wie `readUpload`, aber für große Dateien (Fotos als ZIP, Spec Bilder B4): derselbe Vertrag, dann schreibt der Strom bis zur
 * Byte-Grenze in eine eigene Temp-Datei unter `dir`. Der Aufrufer löscht sie mit `dispose`, auch im Fehlerfall.
 */
const SPACE_CHECK_BYTES = 16 * 1024 * 1024;
export async function readUploadToFile(req: Request, rule: UploadRule, dir: string): Promise<{ ctx: UserContext; path: string; dispose: () => Promise<void> }> {
  const ctx = await checkUpload(req, rule);
  const until = Date.now() + (rule.deadlineMs ?? Infinity);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const lowSpace = async () => rule.minFreeBytes !== undefined && await freeBytes(dir) < rule.minFreeBytes;
  if (await lowSpace()) fail('LOW_SPACE');
  const path = join(dir, `upload-${randomBytes(12).toString('hex')}.tmp`);
  const dispose = () => rm(path, { force: true });
  const file = await open(path, 'wx', 0o600); let size = 0; let checked = 0;
  const reader = req.body?.getReader();
  const stop = () => { void reader?.cancel().catch(() => undefined); };
  try {
    if (reader) for (;;) {
      const left = until - Date.now();
      if (left <= 0) { stop(); throw timeoutError(); }
      const { done, value } = await readWithin(reader, Math.min(UPLOAD_IDLE_MS, left));
      if (done) break;
      size += value.byteLength;
      if (size > rule.maxBytes) { stop(); reject('PAYLOAD_TOO_LARGE', 'TOO_LARGE'); }
      await file.write(value);
      if (size - checked >= SPACE_CHECK_BYTES) { checked = size; if (await lowSpace()) { stop(); fail('LOW_SPACE'); } }
    }
  } catch (error) { await file.close(); await dispose(); throw error; }
  await file.close();
  return { ctx, path, dispose };
}

async function checkUpload(req: Request, rule: UploadRule): Promise<UserContext> {
  const ctx = await (rule.auth ?? requireUser)(req.headers);
  if (req.headers.get('origin') !== new URL(getRuntime().config.baseUrl).origin) reject('FORBIDDEN', 'FORBIDDEN_ORIGIN');
  const scope = req.headers.get(SCOPE_HEADER);
  if (!scope || scope !== await formScope(ctx.userId)) reject('CONFLICT', 'ACCOUNT_CHANGED');
  const type = req.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
  if (type !== rule.type) reject('UNSUPPORTED_MEDIA_TYPE', rule.invalidCode);
  rule.precheck?.(ctx);
  const declared = req.headers.get('content-length');
  if (declared !== null && !(Number(declared) <= rule.maxBytes)) reject('PAYLOAD_TOO_LARGE', 'TOO_LARGE');
  return ctx;
}

/**
 * Liest den Strom bis zur Grenze; darüber wird abgebrochen, auch wenn kein oder ein falsches `Content-Length` kam. Mit `timeoutMs` endet ein stillstehender Strom nach dieser
 * Zeit mit `REQUEST_TIMEOUT` (408), mit `idleMs`, sobald so lange zwischen zwei Teilen nichts kam. Abgebrochen wird ohne auf `cancel()` zu warten: eine Quelle, die das nie erledigt, hält sonst die Anfrage fest.
 */
const timeoutError = () => new APIError('REQUEST_TIMEOUT', { code: 'REQUEST_TIMEOUT', message: 'REQUEST_TIMEOUT' });
/** Ein `read()` mit Stillstandsfrist: kommt in `ms` nichts, endet es mit `REQUEST_TIMEOUT` (408) und bricht den Strom ab, ohne darauf zu warten. */
async function readWithin(reader: ReadableStreamDefaultReader<Uint8Array>, ms: number): Promise<ReadableStreamReadResult<Uint8Array>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const idle = new Promise<never>((_, fail) => { timer = setTimeout(() => { fail(timeoutError()); void reader.cancel().catch(() => undefined); }, ms); });
  try { return await Promise.race([reader.read(), idle]); } finally { clearTimeout(timer); }
}
export async function readLimited(stream: ReadableStream<Uint8Array> | null, maxBytes: number, opts: { timeoutMs?: number; idleMs?: number } = {}): Promise<Uint8Array> {
  if (!stream) return new Uint8Array();
  const reader = stream.getReader();
  const stop = () => { void reader.cancel().catch(() => undefined); };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = opts.timeoutMs === undefined ? null : new Promise<never>((_, fail) => { timer = setTimeout(() => {
    // Erst die Frist melden, dann abbrechen: `cancel()` beendet ein wartendes `read()` mit `done`, das sonst als vollständiger Inhalt gälte.
    fail(timeoutError()); stop();
  }, opts.timeoutMs); });
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const next = opts.idleMs === undefined ? reader.read() : readWithin(reader, opts.idleMs);
      const { done, value } = await (timeout ? Promise.race([next, timeout]) : next);
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) { stop(); reject('PAYLOAD_TOO_LARGE', 'TOO_LARGE'); }
      chunks.push(value);
    }
  } finally { clearTimeout(timer); }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
  return body;
}

const NO_STORE = { 'cache-control': 'no-store' };

/** Fehler als `{ ok: false, code, … }` mit passendem HTTP-Status; kein Text, kein Stacktrace. */
export function failureResponse(error: unknown): Response {
  const failure = toFailure(error);
  const status = failure.code === 'DB_BUSY' ? 503 : failure.code === 'unknown' ? 500 : (error as APIError).statusCode ?? 500;
  return Response.json(failure, { status, headers: NO_STORE });
}

/** Antwort wie eine Server Action: `{ ok: true, data }` oder der Fehler als Code. */
export async function jsonResult<T>(work: () => Promise<T>): Promise<Response> {
  try { return Response.json({ ok: true, data: await work() }, { headers: NO_STORE }); }
  catch (error) { return failureResponse(error); }
}

/** Herunterladen (Plan M5): nur mit Sitzung, nur eigene Daten; der Inhalt kommt aus Kern-Funktionen mit diesem Kontext. */
export async function download(req: Request, file: { name: string; type: string; body: (ctx: UserContext) => Promise<string | ReadableStream<Uint8Array>> }): Promise<Response> {
  try {
    const ctx = await requireUser(req.headers);
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: getRuntime().config.timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    return new Response(await file.body(ctx), { headers: {
      ...NO_STORE, 'content-type': file.type, 'x-content-type-options': 'nosniff',
      'content-disposition': `attachment; filename="${file.name.replace('{day}', day)}"`,
    } });
  } catch (error) { return failureResponse(error); }
}

/**
 * Bild ausliefern (Spec Bilder B2/B4): nur mit Sitzung; `private, no-cache` mit `ETag`, damit der Browser jedes Mal nachfragt
 * und ein ausgeschalteter Schalter sofort greift (`304` nur, solange das Bild geliefert würde). Ohne Bild `404`, die Oberfläche
 * zeigt dann den Platzhalter.
 */
export async function imageResponse(req: Request, load: (ctx: UserContext) => Promise<{ bytes: Uint8Array; type: string; etag: string; source?: string } | null>): Promise<Response> {
  try {
    const ctx = await requireUser(req.headers);
    const image = await load(ctx);
    if (!image) return new Response(null, { status: 404, headers: NO_STORE });
    // `x-image-source`: Herkunft des ausgelieferten Katalogbilds (Spec Bilder B2 „Nennung“), etwa nach einem Wechsel auf den Spiegel.
    const headers = { 'cache-control': 'private, no-cache', etag: image.etag, 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox", ...(image.source ? { 'x-image-source': image.source } : {}) };
    if (req.headers.get('if-none-match')?.split(',').map(t => t.trim()).includes(image.etag)) return new Response(null, { status: 304, headers });
    return new Response(new Uint8Array(image.bytes), { headers: { ...headers, 'content-type': image.type, 'content-length': String(image.bytes.byteLength) } });
  } catch (error) { return failureResponse(error); }
}
