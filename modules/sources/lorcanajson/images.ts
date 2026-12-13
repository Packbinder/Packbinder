import type { ImageSource } from '../../../src/core/modules/source-module';
// LorcanaJSON nennt Bild-URLs der offiziellen App (Spec Bilder B1a, Entscheid Oliver 01.11.2026 trotz ungeklärter Rechte).
// Verweis: `<voll>|<vorschau>`, je der Pfad unter `/images/`.
const base = 'https://api.lorcana.ravensburger.com/images/';
const path = /^[a-z]{2}\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\.(?:jpe?g|png|webp)$/;
const relative = (url: string | undefined) => url?.startsWith(base) && path.test(url.slice(base.length)) ? url.slice(base.length) : undefined;
export function lorcanaImageRef(images: { full?: string; thumbnail?: string } | undefined): string | undefined {
  const full = relative(images?.full); const thumbnail = relative(images?.thumbnail);
  return full && thumbnail ? `${full}|${thumbnail}` : undefined;
}
export const lorcanaImages: ImageSource = {
  attribution: { de: 'Bilder: LorcanaJSON', en: 'Images: LorcanaJSON' },
  notice: { de: 'Lorcana-Bilder sind nicht von Disney oder Ravensburger herausgegeben oder freigegeben.', en: 'Lorcana images are not published or endorsed by Disney or Ravensburger.' },
  hosts: ['api.lorcana.ravensburger.com'], minIntervalMs: 500, fields: ['images'],
  url(ref, size) {
    const [full, thumbnail, rest] = ref.split('|');
    if (rest !== undefined || !full || !thumbnail || !path.test(full) || !path.test(thumbnail)) return null;
    return base + (size === 'small' ? thumbnail : full);
  },
};
