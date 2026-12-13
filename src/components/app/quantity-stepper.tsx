'use client';
import { Minus, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ComponentProps } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

/** Menge aus einer Eingabe: nur Ziffern zählen, mindestens 1. */
export const parseQuantity = (text: string) => Math.max(1, Number(text.replace(/\D/g, '')) || 1);

export function QuantityStepper({ id, value, onChange }: { id: string; value: number; onChange: (n: number) => void }) {
  const t = useTranslations('add');
  return (
    <div className="flex items-center gap-2">
      <Button type="button" variant="quiet" size="icon" aria-label={t('decrease')} aria-controls={id} disabled={value <= 1} onClick={() => onChange(Math.max(1, value - 1))}><Minus aria-hidden /></Button>
      <Input id={id} name="quantity" inputMode="numeric" pattern="[0-9]*" value={value} onChange={e => onChange(parseQuantity(e.target.value))} className="w-16 text-center tabular-nums" />
      <Button type="button" variant="quiet" size="icon" aria-label={t('increase')} aria-controls={id} onClick={() => onChange(value + 1)}><Plus aria-hidden /></Button>
    </div>
  );
}

/** Mengenfeld ohne Knöpfe, 1 bis 10.000. */
export function QuantityInput({ value, onChange, className, ...props }: { value: number; onChange: (n: number) => void } & Omit<ComponentProps<typeof Input>, 'value' | 'onChange' | 'type'>) {
  return <Input type="number" inputMode="numeric" min={1} max={10000} value={value} onChange={e => onChange(parseQuantity(e.target.value))} className={cn('tabular-nums', className)} {...props} />;
}
