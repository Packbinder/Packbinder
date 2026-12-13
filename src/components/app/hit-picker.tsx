'use client';
import { useTranslations } from 'next-intl';
import type { ComponentProps, ReactNode } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ChoiceCard } from '@/components/ui/choice-card';
import { Input } from '@/components/ui/input';
import { languageOptions, useConditionOptions, variantOptions } from './entry-traits';
import { Field, SelectField } from './form-field';

// Treffer suchen und wählen, Merkmale festlegen: gleich beim Hinzufügen eines Produkts, beim Öffnen und beim Zuordnen.

/** Ein Suchtreffer als wählbare Karte: Name, Angaben, Marke „eigenes Produkt“; `leading`/`trailing` für Bild und Haken. */
export function HitChoice({ chosen, own, title, meta, leading, trailing, onClick }: { chosen: boolean; own: boolean; title: string; meta: string; leading?: ReactNode; trailing?: ReactNode; onClick: () => void }) {
  const t = useTranslations('add');
  return (
    <ChoiceCard chosen={chosen} onClick={onClick}>
      {leading}
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="font-semibold wrap-anywhere">{title}</span>
        <span className="text-note text-muted-foreground">{meta}</span>
      </span>
      {own && <Badge variant="outline">{t('own')}</Badge>}
      {trailing}
    </ChoiceCard>
  );
}

/** Suche über dem Trefferbereich im Dialog: Feld und Knopf. */
export function HitSearchForm({ id, onSubmit, submit, input }: { id: string; onSubmit: NonNullable<ComponentProps<'form'>['onSubmit']>; submit: ReactNode; input?: ComponentProps<typeof Input> }) {
  const t = useTranslations('add');
  return (
    <form onSubmit={onSubmit} role="search" className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
      <Field id={id} label={t('search')}><Input id={id} name="query" type="search" autoComplete="off" enterKeyHint="search" {...input} /></Field>
      <Button type="submit" variant="secondary" className="self-end">{submit}</Button>
    </form>
  );
}

type TraitHit = { kind: 'card' | 'sealed'; languages: string[]; variants: { id: string; label: string }[] };

/** Variante (nur Karten), Sprache und Zustand eines gewählten Treffers; `idOf` vergibt die Feld-IDs, der Aufrufer ordnet sie an. */
export function HitTraitFields<T extends { language: string; condition: string; variant: string | null }>({ hit, traits, onChange, idOf }: { hit: TraitHit; traits: T; onChange: (next: T) => void; idOf: (field: string) => string }) {
  const t = useTranslations('add');
  const conditions = useConditionOptions();
  return (
    <>
      {hit.kind === 'card' && (
        // Offene Variante (Druck-Hinweis aus einer fremden Datei, Spec Fremd-Import §2): erst eine ausdrückliche Wahl, keine Vorbelegung.
        <SelectField id={idOf('variant')} label={t('variant')} value={traits.variant ?? ''} onChange={e => onChange({ ...traits, variant: e.target.value || null })}
          options={[...(traits.variant === null ? [{ value: '', label: t('chooseVariant') }] : []), ...variantOptions(hit.variants)]} />
      )}
      <SelectField id={idOf('language')} label={t('language')} value={traits.language} onChange={e => onChange({ ...traits, language: e.target.value })} options={languageOptions(hit.languages)} />
      <SelectField id={idOf('condition')} label={t('condition')} value={traits.condition} onChange={e => onChange({ ...traits, condition: e.target.value })} options={conditions(hit.kind)} />
    </>
  );
}
