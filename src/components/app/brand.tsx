import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';

// Logo Richtung A „Blätter“ (DESIGN.md, docs/design/logo/): Pfade aus `docs/design/logo/erzeugen.py` (leaves_paths),
// Farben nur aus Tokens. Hintere Blätter in der Textfarbe mit Deckkraft, vorderes Blatt in der Markenfarbe der Fläche.
const BACK = 'M9 10H11V38H9A4 4 0 0 1 5 34V14A4 4 0 0 1 9 10Z';
const MIDDLE = 'M17 6.5H19V41.5H17A4 4 0 0 1 13 37.5V10.5A4 4 0 0 1 17 6.5Z';
const FRONT = 'M26 3H38A5 5 0 0 1 43 8V40A5 5 0 0 1 38 45H26A5 5 0 0 1 21 40V8A5 5 0 0 1 26 3Z'
  + 'M24.5 12a2 2 0 1 0 4 0a2 2 0 1 0 -4 0ZM24.5 24a2 2 0 1 0 4 0a2 2 0 1 0 -4 0ZM24.5 36a2 2 0 1 0 4 0a2 2 0 1 0 -4 0Z';

/**
 * Bildzeichen und Wortmarke; `surface="sidebar"` nimmt die Markenfarbe der Leiste (`sidebar-*`). Die Wortmarke bleibt Inter;
 * `wordmarkClassName` blendet sie bei Platzmangel aus (obere Leiste zwischen 768 und 1024 px).
 */
export function BrandMark({ surface = 'page', wordmarkClassName }: { surface?: 'page' | 'sidebar'; wordmarkClassName?: string }) {
  const t = useTranslations('app');
  return (
    <span className="flex items-center gap-1.5">
      <svg aria-hidden viewBox="0 0 48 48" className="size-6 shrink-0">
        <path d={BACK} className="fill-current opacity-35" />
        <path d={MIDDLE} className="fill-current opacity-60" />
        <path d={FRONT} fillRule="evenodd" className={cn(surface === 'sidebar' ? 'fill-sidebar-primary' : 'fill-primary')} />
      </svg>
      <span className={cn('font-(family-name:--font-inter) text-body font-semibold tracking-[-0.01em]', wordmarkClassName)}>{t('name')}</span>
    </span>
  );
}
