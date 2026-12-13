import { expect, test } from 'vitest';
import { digimoncardio } from './index';
import { sources } from '../index';
import { sourceModuleSchema } from '../../../src/core/modules/source-module';
const NOTICE = 'Card data from digimoncard.io. Digimon Card Game ©Akiyoshi Hongo, Toei Animation; BANDAI. Packbinder is not affiliated with or endorsed by Bandai or digimoncard.io. API: https://digimoncard.io/api-documentation';
test('digimoncardio only distributes keys, has no prices or image provider and carries the notice untranslated (Spec Digimon §2.1)', () => {
  expect(sourceModuleSchema.safeParse(digimoncardio).success).toBe(true);
  expect(digimoncardio.hosts).toEqual(['digimoncard.io']);
  expect(digimoncardio.packageFields).toEqual(['keys']);
  expect(digimoncardio.models).toEqual(['a', 'ci', 'b']);
  expect(digimoncardio.capabilities).toEqual({ catalog: true, productList: false, prices: { fields: {} } });
  expect(digimoncardio.images).toBeUndefined();
  // The API allows 15 requests per 10 seconds per IP (API documentation, ADR 0001); one run reads one list.
  expect(digimoncardio.minIntervalMs).toBeGreaterThanOrEqual(1000);
  expect(digimoncardio.notice).toEqual({ de: NOTICE, en: NOTICE });
  expect(sources).toContain(digimoncardio);
});
