import type { ReactNode } from 'react';
import { LanguageSwitch } from '@/components/app/language-switch';
import { LegalLinks } from '@/components/app/legal-links';

// Anmelden, Registrieren, Passwort: ohne Menü; der Sprachumschalter steht im Fuß (Entscheid Oliver 23.10.2026), denn ohne
// Konto gibt es sonst keinen Weg zur anderen Sprache.
export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <main id="main" className="grid flex-1 place-items-center px-4 py-8 short:py-2">{children}</main>
      <footer className="grid justify-items-center gap-3 px-4 pb-6"><LanguageSwitch /><LegalLinks /></footer>
    </div>
  );
}
