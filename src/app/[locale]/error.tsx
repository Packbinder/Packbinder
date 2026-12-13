'use client';
import { useTranslations } from 'next-intl';
import { ErrorState } from '@/components/app/states';
import { Button } from '@/components/ui/button';

// Unerwarteter Fehler beim Rendern: nur die Meldung `errors.unknown`, nie Fehlertext oder Stacktrace (Plan M5, Fehler).
export default function LocaleError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const t = useTranslations();
  return (
    <main id="main" className="mx-auto grid min-h-dvh max-w-md place-content-center p-6">
      <ErrorState title={t('errors.unknown')} action={<Button onClick={reset}>{t('common.retry')}</Button>} />
    </main>
  );
}
