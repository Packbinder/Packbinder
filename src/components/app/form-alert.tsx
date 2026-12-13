'use client';
import { CircleAlert } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { useTranslations } from 'next-intl';

/** Meldung zu einem Fehlercode in der Sprache der Seite; unbekannte Codes zeigen `errors.unknown`, nie Rohtext. */
export function useErrorText() {
  const t = useTranslations('errors');
  return (code: string) => (t.has(code as 'unknown') ? t(code as 'unknown') : t('unknown'));
}

/** Fehler am Feld: die Meldung, wenn der Fehler dieses Feld betrifft (sonst steht er oben als `FormAlert`). */
export function useFieldError(failure: { code: string; field?: string } | null | undefined) {
  const text = useErrorText();
  return (name: string) => (failure?.field === name ? text(failure.code) : undefined);
}

/** Wie `useFieldError`, dazu die ARIA-Angaben fürs Eingabefeld; `idOf` nennt die ID des Felds. */
export function useFieldErrors(failure: { code: string; field?: string } | null | undefined, idOf: (name: string) => string) {
  const error = useFieldError(failure);
  return { error, invalid: (name: string) => ({ 'aria-invalid': !!error(name) || undefined, 'aria-describedby': error(name) ? `${idOf(name)}-error` : undefined }) };
}

export function FormAlert({ code, id }: { code: string | null | undefined; id?: string }) {
  const text = useErrorText();
  if (!code) return null;
  return (
    <Alert variant="destructive" id={id} tabIndex={-1} className="flex items-start gap-2 text-small outline-none focus-visible:ring-[3px] focus-visible:ring-ring">
      <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />{text(code)}
    </Alert>
  );
}
