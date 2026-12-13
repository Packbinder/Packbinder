import { expect, test } from 'vitest';
import { netdeck } from './index';
import { sourceModuleSchema } from '../../../src/core/modules/source-module';
test('netdeck only distributes keys and has no prices or image provider', () => {
  expect(sourceModuleSchema.safeParse(netdeck).success).toBe(true);
  expect(netdeck.hosts).toEqual(['api.netdeck.gg']);
  expect(netdeck.packageFields).toEqual(['keys']);
  expect(netdeck.capabilities.prices.fields).toEqual({});
  expect(netdeck.images).toBeUndefined();
  expect(netdeck.minIntervalMs).toBe(1000);
});
