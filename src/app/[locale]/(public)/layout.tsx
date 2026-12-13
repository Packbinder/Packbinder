import { BrandMark } from '@/components/app/brand';
import { Link } from '@/i18n/navigation';
import type { ReactNode } from 'react';
import { LanguageSwitch } from '@/components/app/language-switch';

// Öffentliche Seiten (Impressum, Datenschutz): ohne Anmeldung, ohne Menü, mit Sprachumschalter im Fuß.
export default function PublicLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="mx-auto w-full max-w-5xl px-4 py-4 md:px-8"><Link href="/" className="inline-flex min-h-11 items-center"><BrandMark /></Link></header>
      <main id="main" className="mx-auto grid w-full max-w-5xl flex-1 content-start gap-4 px-4 py-8 md:px-8">{children}</main>
      <footer className="flex justify-center px-4 pb-6"><LanguageSwitch /></footer>
    </div>
  );
}
