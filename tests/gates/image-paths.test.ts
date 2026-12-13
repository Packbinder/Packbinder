import { globSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { sourceModules } from '../../src/core/modules/sources';

// Spec Bilder B1d (3): Der App-Code nennt Cardmarket in Bildpfaden nie; der Bildspiegel ist neutral und kennt keine Herkunft.
// Geprüft werden Bildkern, Bildrouten, Bildkomponenten und die Bildteile der Quellen-Module (ohne Tests).
const IMAGE_PATHS = ['src/core/images/**/*.ts', 'src/app/api/images/**/*.ts', 'src/app/api/photos/**/*.ts', 'src/app/api/photos.zip/**/*.ts',
  'src/app/api/restore/photos/**/*.ts', 'src/components/app/item-image.tsx', 'src/components/app/entry-photo.tsx', 'src/components/app/admin-images.tsx', 'modules/sources/*/images.ts'];
export function namesCardmarket(code: string): boolean { return /card\s*-?\s*market|\bcm[-_]?(card|image|img)/i.test(code); }

test('image code never names Cardmarket', () => {
  const files = IMAGE_PATHS.flatMap(p => globSync(p)).filter(p => !/\.test\.tsx?$/.test(p));
  expect(files.length).toBeGreaterThan(10);
  expect(files.filter(p => namesCardmarket(readFileSync(p, 'utf8')))).toEqual([]);
});
test('no source module offers images from Cardmarket hosts', () => {
  expect(sourceModules().flatMap(s => s.images?.hosts ?? []).filter(h => namesCardmarket(h))).toEqual([]);
  expect(sourceModules().find(s => s.id === 'cardmarket')?.images).toBeUndefined();
});
test('the rule catches spellings', () => {
  expect(['cardmarket', 'Card-Market', 'downloads.s3.cardmarket.com', 'cm-card-image-sync'].every(namesCardmarket)).toBe(true);
  expect(namesCardmarket('const mirror = MIRROR_ID;')).toBe(false);
});
