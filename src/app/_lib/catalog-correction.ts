import type { UserContext } from '@/core/auth/types';
import { catalogCardRarities } from '@/core/catalog/repo/browse';
import { ownCorrections } from '@/core/collection/corrections';
import type { Locale } from '@/i18n/routing';
import type { CorrectionTarget } from '@/components/app/catalog-correction';
import { getTranslations } from 'next-intl/server';
import { variantOf } from '@/core/catalog/corrections';
import { gameOf, pick, pickName } from './collection-data';

type Row = { id: string; nameEn: string; nameDe?: string | null; number?: string | null; rarity?: string | null; variants?: string[] | null };
/**
 * Korrigieren an der Katalogzeile (Spec Katalog korrigieren §3.1): heutige Rohwerte, fehlende Varianten des Spiels, Seltenheiten des Spiels für die
 * Auswahl und die eigenen offenen Vorschläge je Zeile. Eine Seite, eine Abfrage je Art.
 */
export async function correctionTargets(ctx: UserContext, gameId: string, kind: 'card' | 'sealed', rows: Row[], locale: Locale): Promise<Map<string, CorrectionTarget>> {
  const manifest = gameOf(gameId);
  const pending = await ownCorrections(ctx, rows.map(r => r.id));
  const rarities = kind === 'card' && rows.length ? catalogCardRarities(ctx, gameId) : [];
  return new Map(rows.map(r => [r.id, {
    itemId: r.id, kind, name: pickName({ en: r.nameEn, de: r.nameDe ?? null }, locale),
    current: { nameEn: r.nameEn, nameDe: r.nameDe ?? null, number: r.number ?? null, rarity: r.rarity ?? null },
    missingVariants: kind === 'card' ? (manifest?.variants ?? []).filter(v => !r.variants?.includes(v.id)).map(v => ({ id: v.id, label: pick(v.names, locale) })) : [],
    rarities, pending: pending.get(r.id) ?? [],
  }]));
}

/** Bezeichnung eines Korrekturfeldes für Listen (Prüfen, Verwaltung); `variant:<id>` mit dem Namen der Variante des Spiels. */
export async function correctionFieldLabels(locale: Locale) {
  const t = await getTranslations({ locale, namespace: 'correction' });
  return (gameId: string, field: string) => {
    const variant = variantOf(field);
    if (variant === null) return t(`field.${field as 'nameEn'}`);
    const names = gameOf(gameId)?.variants.find(v => v.id === variant)?.names;
    return t('fieldVariant', { variant: names ? pick(names, locale) : variant });
  };
}
