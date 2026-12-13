import createMiddleware from 'next-intl/middleware';
import { NextRequest, NextResponse } from 'next/server';
import { setPathWithoutBadSuffix } from './app/_lib/set-path';
import { PATH_HEADER } from './app/_lib/path-header';
import { routing } from './i18n/routing';

const intl = createMiddleware(routing);

// HSTS nur bei einer Instanz unter https (TCG-1). Hier statt in `headers()` der next.config.ts: Die wird beim Build ausgewertet, BASE_URL gilt erst
// zur Laufzeit. Der Browser lernt es von den Seiten; `/api` bleibt bewusst außerhalb des Proxys, der Inhalte über 10 MiB abschneiden würde (Uploads).
function withHsts<T extends NextResponse>(response: T): T {
  if (/^https:/i.test(process.env.BASE_URL ?? '')) response.headers.set('Strict-Transport-Security', 'max-age=31536000');
  return response;
}

// Der Pfad der Anfrage geht als Header an die Seiten (Rücksprung nach der Anmeldung); ein mitgeschickter Wert wird ersetzt.
export default function proxy(request: NextRequest) {
  const setPath = setPathWithoutBadSuffix(request.nextUrl.pathname);
  if (setPath) return withHsts(NextResponse.redirect(new URL(setPath + request.nextUrl.search, request.url), 308));
  // next-intl decodes percent escapes before rewriting; a literal percent then breaks Next's URI parser.
  try {
    if (decodeURI(request.nextUrl.pathname).includes('%')) return withHsts(new NextResponse(null, { status: 404 }));
  } catch { return withHsts(new NextResponse(null, { status: 404 })); }
  const headers = new Headers(request.headers);
  headers.set(PATH_HEADER, request.nextUrl.pathname + request.nextUrl.search);
  return withHsts(intl(new NextRequest(request.url, { headers, method: request.method })));
}

// Ohne /api/* (Plan M5), ohne Next-Interna und Dateien mit Endung, ohne `/` selbst (Sprachweiche in `app/page.tsx`).
export const config = { matcher: ['/((?!api|_next|_vercel|.*\\..*).+)'] };
