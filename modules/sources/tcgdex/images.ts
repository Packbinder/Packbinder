import type { ImageSource } from '../../../src/core/modules/source-module';
// Bildbasis eines Kartendatensatzes: `https://assets.tcgdex.net/<sprache>/<serie>/<set>/<nr>`; gespeichert ohne Sprache.
const segment = '(?!\\.\\.?(?:/|$))[A-Za-z0-9._-]+';
const refPattern = new RegExp(`^${segment}/${segment}/${segment}$`);
const basePattern = /^https:\/\/assets\.tcgdex\.net\/[a-z]{2}(?:-[a-z]{2})?\/(.+)$/;
// Sprachen des Postens → Pfad bei TCGdex; übrige nehmen Englisch.
const languages: Record<string, string> = { en: 'en', de: 'de', fr: 'fr', it: 'it', es: 'es', pt: 'pt', ja: 'ja', ko: 'ko', 'zh-Hans': 'zh-cn', 'zh-Hant': 'zh-tw' };
export function tcgdexImageRef(image: string | undefined): string | undefined {
  const ref = image ? basePattern.exec(image)?.[1] : undefined;
  return ref && refPattern.test(ref) ? ref : undefined;
}
export const tcgdexImages: ImageSource = {
  attribution: { de: 'Bilder: TCGdex', en: 'Images: TCGdex' }, hosts: ['assets.tcgdex.net'], minIntervalMs: 100, fields: ['image'],
  url(ref, size, language) {
    if (!refPattern.test(ref)) return null;
    return `https://assets.tcgdex.net/${languages[language ?? 'en'] ?? 'en'}/${ref}/${size === 'small' ? 'low' : 'high'}.webp`;
  },
};
