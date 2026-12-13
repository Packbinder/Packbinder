import type { ImageSource } from '../../../src/core/modules/source-module';
// Scryfall-Dateiserver (Spec Bilder B1): Bild unverändert, nie zuschneiden; Verweis ist `identifiers.scryfallId` aus MTGJSON.
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function scryfallImageRef(id: string | undefined): string | undefined { return id && uuid.test(id) ? id : undefined; }
export const scryfallImages: ImageSource = {
  attribution: { de: 'Bilder: Scryfall', en: 'Images: Scryfall' }, hosts: ['cards.scryfall.io'], minIntervalMs: 100,
  url(ref, size) { return uuid.test(ref) ? `https://cards.scryfall.io/${size}/front/${ref[0]}/${ref[1]}/${ref}.jpg` : null; },
};
