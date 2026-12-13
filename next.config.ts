import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

const CSP = "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'";

const nextConfig: NextConfig = {
  output: 'standalone',
  experimental: { cpus: 1 },
  // `next dev` schreibt sonst einen eigenen Block in AGENTS.md; die Landkarte pflegt das Repo selbst.
  agentRules: false,
  poweredByHeader: false,
  // Der Proxy-Adapter normalisiert Umschreibziele sonst über NextURL (127.x, [::1] → localhost); bei HOSTNAME=127.0.0.1
  // hält der Router das Ziel dann für fremd und die übersetzten Pfade landen in einer Umleitungsschleife.
  skipProxyUrlNormalize: true,
  // Alte Adressen leiten dauerhaft (308) auf die Tabs der Einstellungen, den Menüpunkt Prüfen und Hinzufügen um (Entscheid Oliver
  // 23.10.2026). Sie laufen vor dem Proxy; Abfrage-Parameter gehen mit.
  // Sicherheits-Kopfzeilen für alle Routen (TCG-1). CSP durchgesetzt ohne Nonce, also ohne `script-src` (Security-Check TCG-5);
  // Bildantworten setzen ihre strengere eigene. HSTS hängt an BASE_URL und setzt deshalb `src/proxy.ts`.
  async headers() {
    return [{ source: '/:path*', headers: [
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'X-Frame-Options', value: 'DENY' },
      { key: 'Referrer-Policy', value: 'same-origin' },
    ] }, {
      // Nicht auf Bildantworten: Next ließe eine schon gesetzte Kopfzeile stehen und verwürfe die strengere der Route (`imageResponse`).
      source: '/:path((?!api/images/|api/photos/).*)', headers: [{ key: 'Content-Security-Policy', value: CSP }],
    }];
  },
  async redirects() {
    return [
      ['/en/register', '/en/sign-up'],
      ['/de/addons', '/de/einstellungen/addons'], ['/en/addons', '/en/settings/addons'],
      ['/de/addons/:addon/:path+', '/de/einstellungen/addons/:addon/:path+'], ['/en/addons/:addon/:path+', '/en/settings/addons/:addon/:path+'],
      ['/de/eintragen/pruefen', '/de/pruefen'], ['/en/add/review', '/en/review'],
      // „Hinzufügen“ statt „Eintragen“ (Entscheid Oliver 23.10.2026).
      ['/de/eintragen', '/de/hinzufuegen'], ['/de/eintragen/produkt', '/de/hinzufuegen/produkt'],
    ].map(([source, destination]) => ({ source, destination, permanent: true }))
      // Blättern der Prüflisten stand bisher auf der einen Verwaltungsseite.
      .concat(['open', 'confirmed'].flatMap(key => [['/de/einstellungen/verwaltung', '/de/einstellungen/verwaltung/prueflisten'], ['/en/settings/admin', '/en/settings/admin/review']]
        .map(([source, destination]) => ({ source, destination, permanent: true, has: [{ type: 'query' as const, key }] }))));
  },
  outputFileTracingIncludes: { '/*': ['node_modules/better-sqlite3/build/**', 'modules/addons/*/drizzle/*.sql'] },
};
export default createNextIntlPlugin('./src/i18n/request.ts')(nextConfig);
