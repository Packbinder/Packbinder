import { expect, test } from 'vitest';
import { sources } from '../../modules/sources';
import { catalogFieldSchema } from '../../src/core/catalog/fields';

// Spec Bilder B1c: Jede Bildquelle steht im Quellen-Modul; der Kern speichert nur den Verweis, das Modul baut die URL.
const samples: Record<string, { ref: string; small: string; large: string; de?: string }> = {
  ygoprodeck: {ref:'123',small:'https://images.ygoprodeck.com/images/cards_small/123.jpg',large:'https://images.ygoprodeck.com/images/cards/123.jpg'},
  tcgdex: { ref: 'swsh/swsh3/136', small: 'https://assets.tcgdex.net/en/swsh/swsh3/136/low.webp', large: 'https://assets.tcgdex.net/en/swsh/swsh3/136/high.webp', de: 'https://assets.tcgdex.net/de/swsh/swsh3/136/low.webp' },
  mtgjson: { ref: '0000579f-7b35-4ed3-b44c-db2a538066fe', small: 'https://cards.scryfall.io/small/front/0/0/0000579f-7b35-4ed3-b44c-db2a538066fe.jpg', large: 'https://cards.scryfall.io/large/front/0/0/0000579f-7b35-4ed3-b44c-db2a538066fe.jpg' },
  tcgcsv: { ref: '12345', small: 'https://tcgplayer-cdn.tcgplayer.com/product/12345_200w.jpg', large: 'https://tcgplayer-cdn.tcgplayer.com/product/12345_in_1000x1000.jpg' },
  lorcanajson: { ref: 'en/set1/1_full.jpg|en/set1/1_thumb.jpg', small: 'https://api.lorcana.ravensburger.com/images/en/set1/1_thumb.jpg', large: 'https://api.lorcana.ravensburger.com/images/en/set1/1_full.jpg' },
};
test('the three card sources and TCGCSV for sealed describe their images; URLs stay on the module hosts', () => {
  expect(sources.filter(s => s.images).map(s => s.id).sort()).toEqual(Object.keys(samples).sort());
  for (const source of sources.filter(s => s.images)) {
    const images = source.images!; const sample = samples[source.id];
    expect(images.hosts.length).toBeGreaterThan(0);
    expect(images.attribution.de.length && images.attribution.en.length).toBeTruthy();
    expect(images.url(sample.ref, 'small')).toBe(sample.small);
    expect(images.url(sample.ref, 'large')).toBe(sample.large);
    for (const size of ['small', 'large'] as const) {
      const url = new URL(images.url(sample.ref, size, 'de')!);
      expect(url.protocol).toBe('https:'); expect(images.hosts).toContain(url.hostname);
    }
    for (const bad of ['', '../x', 'a/../../b', 'https://evil.test/x.jpg', 'a\nb', '%2e%2e/x']) expect(images.url(bad, 'small')).toBeNull();
  }
  expect(sources.find(s => s.id === 'tcgdex')!.images!.url(samples.tcgdex.ref, 'small', 'de')).toBe(samples.tcgdex.de);
  // Unbekannte Sprache fällt auf die Standardsprache der Quelle zurück.
  expect(sources.find(s => s.id === 'tcgdex')!.images!.url(samples.tcgdex.ref, 'small', 'xx')).toBe(samples.tcgdex.small);
  expect(sources.find(s => s.id === 'lorcanajson')!.images!.notice?.de).toContain('Disney');
  // Sealed (Spec Bilder B1d (2)): nur TCGCSV liest einen Verweis aus vorhandenen Schlüsseln (`productId:subType`).
  expect(sources.filter(s => s.images?.sealed).map(s => s.id)).toEqual(['tcgcsv']);
  expect(sources.find(s => s.id === 'tcgcsv')!.images!.sealed!.refFromKey('12345:Normal')).toBe('12345');
  expect(sources.find(s => s.id === 'tcgcsv')!.images!.sealed!.refFromKey('x:Normal')).toBeNull();
});
test('image references are a catalog field and go into the package only for MIT sources', () => {
  expect(catalogFieldSchema.options).toContain('imageRef');
  expect(sources.filter(s => s.packageFields.includes('imageRef')).map(s => s.id).sort()).toEqual(['mtgjson', 'tcgdex']);
});
