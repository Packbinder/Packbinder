import { expect, test } from 'vitest';
import { punkrecords } from './index';
import { sources } from '../index';
import { sourceModuleSchema } from '../../../src/core/modules/source-module';
const NOTICE = 'Card data from the official ONE PIECE CARD GAME card list via punk-records. ©Eiichiro Oda/Shueisha, Toei Animation; BANDAI. Packbinder is not affiliated with or endorsed by Bandai.';
test('punkrecords only distributes keys, has no prices or image provider and carries the Bandai notice untranslated', () => {
  expect(sourceModuleSchema.safeParse(punkrecords).success).toBe(true);
  expect(punkrecords.hosts).toEqual(['raw.githubusercontent.com']);
  expect(punkrecords.packageFields).toEqual(['keys']);
  expect(punkrecords.capabilities.prices.fields).toEqual({});
  expect(punkrecords.images).toBeUndefined();
  expect(punkrecords.minIntervalMs).toBe(1000);
  expect(punkrecords.notice).toEqual({ de: NOTICE, en: NOTICE });
  expect(sources).toContain(punkrecords);
});
