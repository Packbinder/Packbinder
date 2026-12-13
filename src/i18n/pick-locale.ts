import { routing, type Locale } from './routing';

const supported = (value: string | null | undefined): Locale | null =>
  (routing.locales as readonly string[]).includes(value ?? '') ? value as Locale : null;

/** Sprache für `/` (Spec §8.1): die des Kontos, sonst die erste unterstützte des Browsers nach Gewicht, sonst Englisch. */
export function pickLocale(account: string | null | undefined, acceptLanguage: string | null | undefined): Locale {
  const fromAccount = supported(account);
  if (fromAccount) return fromAccount;
  const ranked = (acceptLanguage ?? '').split(',').map((part, index) => {
    const [tag, ...params] = part.trim().split(';');
    const q = Number(params.map(p => p.trim()).find(p => p.startsWith('q='))?.slice(2) ?? 1);
    return { lang: tag.split('-')[0].toLowerCase(), q: Number.isFinite(q) ? q : 0, index };
  }).filter(r => r.q > 0).sort((a, b) => b.q - a.q || a.index - b.index);
  return ranked.map(r => supported(r.lang)).find(Boolean) ?? 'en';
}
