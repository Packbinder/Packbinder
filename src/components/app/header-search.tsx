'use client';
import { Search, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useRouter } from '@/i18n/navigation';
import { cn } from '@/lib/utils';

const DESKTOP = '(min-width: 768px)';

/** `/` springt ins Suchfeld, außer beim Tippen in einem Feld. */
function useSlashKey(enabled: () => boolean, open: () => void) {
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey || !enabled()) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
      event.preventDefault();
      open();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
}

function useSubmit() {
  const router = useRouter();
  return (event: FormEvent<HTMLFormElement>, after?: () => void) => {
    event.preventDefault();
    const q = String(new FormData(event.currentTarget).get('q') ?? '').trim();
    if (!q) return;
    router.push({ pathname: '/search', query: { q } });
    after?.();
  };
}

/**
 * Suche oben rechts (Spec §8.1, Entscheid Orchestrator 23.10.2026). `bar`: Feld in der oberen Leiste ab 768 px; `header`: Lupe in
 * der Kopfzeile am Handy, die ein Feld über der Kopfzeile öffnet. `/` fokussiert, Enter sucht, Esc leert bzw. schließt.
 */
export function HeaderSearch({ variant }: { variant: 'bar' | 'header' }) {
  const t = useTranslations('search');
  const submit = useSubmit();
  const input = useRef<HTMLInputElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const desktop = () => window.matchMedia(DESKTOP).matches;
  useSlashKey(() => (variant === 'bar') === desktop(), () => (variant === 'bar' ? input.current?.focus() : setOpen(true)));
  useEffect(() => { if (open) input.current?.focus(); }, [open]);
  const close = () => { setOpen(false); toggle.current?.focus(); };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    if (variant === 'header') close(); else { event.currentTarget.value = ''; event.currentTarget.blur(); }
  };
  const field = (
    <Input ref={input} type="search" name="q" maxLength={100} autoComplete="off" enterKeyHint="search" aria-label={t('label')} placeholder={t('placeholder')}
      onKeyDown={onKeyDown} className={cn('h-10', variant === 'bar' && 'w-36 max-w-full bg-background text-foreground lg:w-56')} />
  );
  if (variant === 'bar') {
    return <form role="search" aria-label={t('label')} onSubmit={event => submit(event, () => input.current?.blur())} className="min-w-0 lg:shrink-0">{field}</form>;
  }
  return (
    <>
      <Button ref={toggle} type="button" variant="quiet" size="icon" className="[&_svg]:size-5" aria-label={t('open')} title={t('open')} aria-expanded={open} aria-controls="header-search" onClick={() => setOpen(true)}>
        <Search aria-hidden />
      </Button>
      {open && (
        <form id="header-search" role="search" aria-label={t('label')} onSubmit={event => submit(event, () => setOpen(false))}
          className="absolute inset-0 z-10 flex items-center gap-2 bg-background px-4">
          {field}
          <Button type="button" variant="quiet" size="icon" className="[&_svg]:size-5" aria-label={t('close')} title={t('close')} onClick={close}>
            <X aria-hidden />
          </Button>
        </form>
      )}
    </>
  );
}
