import { expect, test, vi } from 'vitest';
vi.mock('../../../modules/addons', async () => ({ addons: [(await import('../../../tests/fixtures/addons/test-addon')).testAddon] }));
import { testAddon } from '../../../tests/fixtures/addons/test-addon';
import { addonManifestSchema } from './addon-manifest';
import { registeredAddons } from './registry';
test('S2: production module is registered once and original mutations cannot replace its identity or permissions', () => {
  const parse = vi.spyOn(addonManifestSchema, 'parse');
  const first = registeredAddons()[0];
  testAddon.manifest.id = 'changed'; testAddon.manifest.permissions.length = 0; testAddon.manifest.hosts.push('evil.example.test');
  const next = registeredAddons()[0];
  expect(next).toBe(first); expect(parse).toHaveBeenCalledTimes(1);
  expect(next.addon.manifest.id).toBe('test'); expect(next.addon.manifest.permissions).toContain('entries');
  expect(next.addon.manifest.hosts).not.toContain('evil.example.test'); expect(next.migrationsDir).toMatch(/modules\/addons\/test\/drizzle$/);
});
