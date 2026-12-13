'use client';
import { useLocale, useTranslations } from 'next-intl';
import { useParams, useSearchParams } from 'next/navigation';
import { Suspense, type ComponentProps } from 'react';
import { Link, usePathname } from '@/i18n/navigation';
import { routing } from '@/i18n/routing';
import { PERSIST_EVENT } from './form-state';

/**
 * Gleiche Seite in der anderen Sprache, mit denselben Abfrage-Parametern. Ändert nicht die Sprache des Kontos.
 * Vor dem Wechsel halten offene Formulare ihren Inhalt (`PERSIST_EVENT`), die neue Seite setzt ihn wieder ein; ein Klick mit
 * Zusatztaste öffnet einen neuen Tab und speichert nichts.
 */
export function LanguageSwitch() {
  // useSearchParams braucht eine Suspense-Grenze, sonst bricht das Vorrendern statischer Seiten ab.
  return <Suspense fallback={null}><Switch /></Suspense>;
}

function Switch() {
  const t = useTranslations('language');
  const locale = useLocale();
  const pathname = usePathname();
  const params = useParams();
  const search = useSearchParams();
  const href = { pathname, params, query: Object.fromEntries(search.entries()) } as unknown as ComponentProps<typeof Link>['href'];
  return (
    <div role="group" aria-label={t('label')} className="inline-flex rounded-md bg-muted p-0.5 text-note font-normal">
      {routing.locales.map(l => l === locale
        ? <span key={l} aria-current="true" lang={l} className="rounded-[calc(var(--radius)*0.5)] bg-card px-2.5 py-1.5 pointer-coarse:px-3.5 pointer-coarse:py-3.5 text-foreground shadow-xs">{l.toUpperCase()}</span>
        : (
          <Link key={l} locale={l} href={href} hrefLang={l} onClick={event => { if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) window.dispatchEvent(new Event(PERSIST_EVENT)); }} className="rounded-[calc(var(--radius)*0.5)] px-2.5 py-1.5 pointer-coarse:px-3.5 pointer-coarse:py-3.5 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring">
            {l.toUpperCase()}<span className="sr-only"> {t('switchTo', { language: t(l) })}</span>
          </Link>
        ))}
    </div>
  );
}
