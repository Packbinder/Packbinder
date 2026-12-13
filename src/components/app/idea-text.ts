import type { IdeaText } from '@/core/ideas/ideas';

/** Titel oder kurzer Text in der Sprache der Seite, sonst die andere; der Kern liefert `null` für eine fehlende Sprache. */
export function pickIdeaText(text: IdeaText, locale: string): string {
  if (typeof text.de === 'string' && locale !== 'en') return text.de;
  if (typeof text.en === 'string' && (locale === 'en' || typeof text.de !== 'string')) return text.en;
  return typeof text.de === 'string' ? text.de : '';
}

