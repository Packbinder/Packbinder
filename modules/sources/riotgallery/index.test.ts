import { expect, test } from 'vitest';
import { riotgallery } from './index';
import { sources } from '../index';
import { sourceModuleSchema } from '../../../src/core/modules/source-module';
test('riotgallery only distributes keys and has no prices or image provider', () => {
  expect(sourceModuleSchema.safeParse(riotgallery).success).toBe(true);
  expect(riotgallery.hosts).toEqual(['content.publishing.riotgames.com']);
  expect(riotgallery.packageFields).toEqual(['keys']);
  expect(riotgallery.capabilities.prices.fields).toEqual({});
  expect(riotgallery.images).toBeUndefined();
  expect(riotgallery.minIntervalMs).toBe(1000);
  expect(sources).toContain(riotgallery);
});
