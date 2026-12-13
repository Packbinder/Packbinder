'use client';
import { Eye, EyeOff } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { setPrivacy, usePrivacyMode } from './privacy';

/** Schalter in der oberen Leiste: wirkt sofort; ohne Neuladen, weil das Verdecken CSS ist. */
export function PrivacyToggle({ initial, surface }: { initial: boolean; surface: 'bar' | 'page' }) {
  const t = useTranslations('nav');
  const on = usePrivacyMode(initial);
  const Icon = on ? EyeOff : Eye;
  return (
    <Button type="button" variant="quiet" size="icon" aria-pressed={on} aria-label={t('privacy')} title={t('privacyHint')} onClick={() => setPrivacy(!on)}
      className={cn('size-10 shrink-0', surface === 'bar' ? 'text-sidebar-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground focus-visible:ring-sidebar-ring' : 'text-muted-foreground hover:text-foreground')}>
      <Icon aria-hidden className="size-5" />
    </Button>
  );
}
