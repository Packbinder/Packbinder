import { useTranslations } from 'next-intl';
import type { SelectOption } from './form-field';

// Merkmale eines Postens: Sprache, Zustand, Variante als Auswahl; dieselben Listen beim Hinzufügen, Öffnen, Zuordnen und Bearbeiten.

export const CARD_CONDITIONS = ['MT', 'NM', 'EX', 'GD', 'LP', 'PL', 'PO'];
export const SEALED_CONDITIONS = ['sealed', 'damaged'];
export const conditionsFor = (kind: 'card' | 'sealed') => (kind === 'card' ? CARD_CONDITIONS : SEALED_CONDITIONS);

export const languageOptions = (languages: string[]): SelectOption[] => languages.map(l => ({ value: l, label: l.toUpperCase() }));
export const nameOptions = (items: { id: string; name: string }[]): SelectOption[] => items.map(i => ({ value: i.id, label: i.name }));
export const variantOptions = (variants: { id: string; label: string }[]): SelectOption[] => variants.map(v => ({ value: v.id, label: v.label }));

/** Zustände einer Art mit Text in der Sprache der Seite. */
export function useConditionOptions() {
  const t = useTranslations('condition');
  return (kind: 'card' | 'sealed'): SelectOption[] => conditionsFor(kind).map(c => ({ value: c, label: t(c as 'NM') }));
}
