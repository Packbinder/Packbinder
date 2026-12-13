import { unsubscribeMonthlyReport } from '@/core/pricing/monthly-report';
import { getRuntime } from '@/core/runtime';
import { routing } from '@/i18n/routing';
import { failureResponse, readLimited, reject, UPLOAD_IDLE_MS } from '@/app/_lib/upload';

/**
 * Abmeldelink des Monatsberichts (Spec Monatsbericht §2.1): öffentlich, ohne Sitzung, daher eng ausgenommen vom Upload-Vertrag (`GUARD_EXEMPT`).
 * Prüft `Origin` = `BASE_URL`, Formular-Content-Type und höchstens 1 KiB, liest nur den Token und ändert nur den Schalter seines Kontos. Antwortet
 * mit einer Weiterleitung auf die Abmeldeseite („abgemeldet“ oder „Link ungültig“), ohne zu verraten, ob es das Konto gibt.
 */
const MAX_BYTES = 1024;
export async function POST(req: Request): Promise<Response> {
  try {
    const { baseUrl } = getRuntime().config;
    if (req.headers.get('origin') !== new URL(baseUrl).origin) reject('FORBIDDEN', 'FORBIDDEN_ORIGIN');
    if (req.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/x-www-form-urlencoded') reject('UNSUPPORTED_MEDIA_TYPE', 'BAD_REQUEST');
    const declared = req.headers.get('content-length');
    if (declared !== null && !(Number(declared) <= MAX_BYTES)) reject('PAYLOAD_TOO_LARGE', 'TOO_LARGE');
    const body = await readLimited(req.body, MAX_BYTES, { idleMs: UPLOAD_IDLE_MS });
    const done = unsubscribeMonthlyReport(getRuntime().db, new URLSearchParams(new TextDecoder().decode(body)).get('token') ?? '');
    const locale = new URL(req.url).searchParams.get('locale') === 'en' ? 'en' : 'de';
    const target = new URL(`/${locale}${routing.pathnames['/monthly-report/unsubscribe'][locale]}`, baseUrl); target.searchParams.set('status', done ? 'done' : 'invalid');
    return new Response(null, { status: 303, headers: { location: target.href, 'cache-control': 'no-store' } });
  } catch (error) { return failureResponse(error); }
}
