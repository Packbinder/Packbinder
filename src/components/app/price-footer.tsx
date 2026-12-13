'use client';
import { Info } from 'lucide-react';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import type { PriceSourceNote } from '@/app/_lib/collection-view';
import { useCurrencyLabel } from './currency-label';
import { AfterDiscount } from './value';

/**
 * Quellenangabe einer Seite (Spec Preise §7.7b, ADR 0001): ganz unten eine sehr kleine, gedämpfte Zeile „Preise: Cardmarket · TCGplayer“
 * mit den Quellen der sichtbaren Marktwerte, am Ende ein (i). Das (i) ist ein Knopf mit `aria-label`, per Tastatur und Tippen bedienbar;
 * es nennt je Währung die Herkunft (Pflichtangabe) und die letzte Aktualisierung. Ohne sichtbaren Marktwert keine Zeile.
 */
export function PriceFooter({ notes, discounted = false, importedUntil = null }: { notes: PriceSourceNote[]; /** Abschlag eingeschaltet (Spec Abschlag §3). */ discounted?: boolean;
  /** Letzter Tag mit übernommenem Wertverlauf (Spec Karten §3): „Wertverlauf bis <Tag> aus dem Umzug“. */ importedUntil?: string | null }) {
  const t = useTranslations('value');
  const format = useFormatter();
  const locale = useLocale() as 'de' | 'en';
  const currency = useCurrencyLabel();
  const date = (day: string) => format.dateTime(new Date(`${day}T12:00:00Z`), { dateStyle: 'medium' });
  const imported = importedUntil && <span className="mt-10 block text-note text-muted-foreground">{t('footerImported', { date: date(importedUntil) })}</span>;
  if (!notes.length) return imported || null;
  return (
    <>
    {imported}
    <p className={`${imported ? 'mt-2' : 'mt-10'} flex items-center gap-1 text-note text-muted-foreground`}>
      <span>{t('footerSources', { sources: notes.map(n => n.name).join(' · ') })}</span>
      {discounted && <><span aria-hidden>·</span><AfterDiscount className="text-note" /></>}
      <Popover>
        <PopoverTrigger aria-label={t('footerInfo')}
          className="grid size-6 place-items-center rounded-full outline-none pointer-coarse:hit-area hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring">
          <Info aria-hidden className="size-3.5" />
        </PopoverTrigger>
        <PopoverContent aria-label={t('footerInfo')}>
          <ul className="grid gap-2">
            {notes.map(note => (
              <li key={note.id} className="grid gap-0.5">
                <span className="font-normal">{currency([note.currency])}</span>
                <span>{note.attribution[locale]}</span>
                {note.day && <span className="text-muted-foreground">{t('footerUpdated', { date: date(note.day) })}</span>}
              </li>
            ))}
          </ul>
        </PopoverContent>
      </Popover>
    </p>
    </>
  );
}
