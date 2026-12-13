import { defineRouting } from 'next-intl/routing';

// Übersetzte Pfade (Plan M5, Global Constraints). Interne Namen sind die englischen Pfade.
export const routing = defineRouting({
  locales: ['de', 'en'],
  defaultLocale: 'en',
  localePrefix: 'always',
  pathnames: {
    '/': '/',
    '/[...rest]': '/[...rest]',
    '/collection': { de: '/bestand', en: '/collection' },
    '/collection/cards': { de: '/bestand/karten', en: '/collection/cards' },
    '/collection/sealed': { de: '/bestand/produkte', en: '/collection/sealed' },
    // Liste „Zu klären“ aus dem Umzug (Nachtrag Abgleich §2); statischer Pfad vor `[game]`.
    '/collection/pending': { de: '/bestand/zu-klaeren', en: '/collection/to-resolve' },
    // Wunschliste (Spec Wunschliste §1); statischer Pfad vor `[game]`.
    '/collection/wishlist': { de: '/bestand/wunschliste', en: '/collection/wishlist' },
    '/collection/alerts': { de: '/bestand/hinweise', en: '/collection/alerts' },
    // Monatsrückblick (Spec Rückblick §4); statischer Pfad vor `[game]`.
    '/collection/review': { de: '/bestand/rueckblick', en: '/collection/review' },
    '/collection/[game]': { de: '/bestand/[game]', en: '/collection/[game]' },
    '/collection/[game]/cards': { de: '/bestand/[game]/karten', en: '/collection/[game]/cards' },
    '/collection/[game]/sealed': { de: '/bestand/[game]/produkte', en: '/collection/[game]/sealed' },
    '/add': { de: '/hinzufuegen', en: '/add' },
    '/add/sealed': { de: '/hinzufuegen/produkt', en: '/add/sealed' },
    '/catalog': { de: '/katalog', en: '/catalog' },
    // Release-Kalender (Spec Kalender §2); statischer Pfad vor `[game]`.
    '/catalog/calendar': { de: '/katalog/kalender', en: '/catalog/calendar' },
    '/catalog/[game]': { de: '/katalog/[game]', en: '/catalog/[game]' },
    '/catalog/[game]/set/[set]': { de: '/katalog/[game]/set/[set]', en: '/catalog/[game]/set/[set]' },
    '/catalog/[game]/sealed': { de: '/katalog/[game]/produkte', en: '/catalog/[game]/sealed' },
    '/catalog/[game]/cards': { de: '/katalog/[game]/karten', en: '/catalog/[game]/cards' },
    '/review': { de: '/pruefen', en: '/review' },
    '/ideas': { de: '/ideen', en: '/ideas' },
    '/search': { de: '/suche', en: '/search' },
    // Ersteinrichtung (Plan Preise T3.2, Spec §6): nur Admin, danach Umleitung zur Übersicht.
    '/setup': { de: '/einrichtung', en: '/setup' },
    // Einstellungen als Tabs mit eigener Adresse (Entscheid Oliver 23.10.2026); `/settings` leitet auf „Konto“ um.
    '/settings': { de: '/einstellungen', en: '/settings' },
    '/settings/account': { de: '/einstellungen/konto', en: '/settings/account' },
    '/settings/appearance': { de: '/einstellungen/aussehen', en: '/settings/appearance' },
    '/settings/data': { de: '/einstellungen/daten', en: '/settings/data' },
    '/settings/addons': { de: '/einstellungen/addons', en: '/settings/addons' },
    '/settings/addons/[addon]/[...path]': { de: '/einstellungen/addons/[addon]/[...path]', en: '/settings/addons/[addon]/[...path]' },
    '/settings/admin': { de: '/einstellungen/verwaltung', en: '/settings/admin' },
    '/settings/admin/accounts': { de: '/einstellungen/verwaltung/konten', en: '/settings/admin/accounts' },
    '/settings/admin/review': { de: '/einstellungen/verwaltung/prueflisten', en: '/settings/admin/review' },
    '/settings/admin/themes': { de: '/einstellungen/verwaltung/themes', en: '/settings/admin/themes' },
    '/settings/admin/log': { de: '/einstellungen/verwaltung/protokoll', en: '/settings/admin/log' },
    '/settings/admin/components': { de: '/einstellungen/verwaltung/bausteine', en: '/settings/admin/components' },
    '/settings/admin/ideas': { de: '/einstellungen/verwaltung/ideen', en: '/settings/admin/ideas' },
    '/verify': { de: '/bestaetigen', en: '/verify' },
    // Abmeldelink des Monatsberichts (Spec Monatsbericht §2.1): öffentlich, ohne Sitzung; die Seite ändert nichts, erst der Knopf.
    '/monthly-report/unsubscribe': { de: '/monatsbericht/abmelden', en: '/monthly-report/unsubscribe' },
    '/sign-in': { de: '/anmelden', en: '/sign-in' },
    '/register': { de: '/registrieren', en: '/sign-up' },
    '/forgot-password': { de: '/passwort-vergessen', en: '/forgot-password' },
    '/reset-password': { de: '/passwort-neu', en: '/reset-password' },
    '/imprint': { de: '/impressum', en: '/imprint' },
    '/privacy': { de: '/datenschutz', en: '/privacy' },
  },
});
export type Locale = (typeof routing.locales)[number];
