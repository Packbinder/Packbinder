import type { ProductLinkInput } from '../../../src/core/modules/source-module';
import { parseProductUrl } from './url';
// API 2.0 Articles, checked 2026-10-22; website parameter spellings from the public CDX index.
const countries: Record<string, number> = { AT: 1, BE: 2, BG: 3, CH: 4, CY: 5, CZ: 6, DE: 7, DK: 8, EE: 9, ES: 10, FI: 11, FR: 12, GB: 13, GR: 14, HU: 15, IE: 16, IT: 17, LI: 18, LT: 19, LU: 20, LV: 21, MT: 22, NL: 23, NO: 24, PL: 25, PT: 26, RO: 27, SE: 28, SI: 30, SK: 31, HR: 35, IS: 37 };
const languages: Record<string, number> = { en: 1, fr: 2, de: 3, es: 4, it: 5, 'zh-Hans': 6, ja: 7, pt: 8, ru: 9, ko: 10, 'zh-Hant': 11 };
// The API documents this order; the website CDX URLs use its one-based ordinal.
const conditions: Record<string, number> = { MT: 1, NM: 2, EX: 3, GD: 4, LP: 5, PL: 6, PO: 7 };
export function productLink(input: ProductLinkInput): string {
  if (!/^[A-Za-z0-9-]+$/.test(input.gameKey)) throw Error('Ungültiger URL-Spielschlüssel');
  const base = `https://www.cardmarket.com/en/${input.gameKey}/Products/`;
  let url = new URL(base + 'Search');
  if (input.path?.startsWith('/') && !input.path.startsWith('//')) {
    const candidate = new URL(input.path, base);
    const parsed = parseProductUrl(candidate.href);
    if (parsed?.gameKey === input.gameKey) url = new URL(candidate.pathname, base);
  }
  if (url.pathname.endsWith('/Search')) url.searchParams.set('searchString', input.name);
  const country = countries[input.country.toUpperCase()]; if (country) url.searchParams.set('sellerCountry', String(country));
  const language = languages[input.language]; if (language) url.searchParams.set('language', String(language));
  const condition = conditions[input.minCondition]; if (condition) url.searchParams.set('minCondition', String(condition));
  return url.href;
}
