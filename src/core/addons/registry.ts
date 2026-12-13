import { resolve } from 'node:path';
import { addons } from '../../../modules/addons';
import { registerUserTable } from '../userdata/registry';
import { addonManifestSchema } from './addon-manifest';
import type { Addon } from './types';
function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') { for (const child of Object.values(value)) deepFreeze(child); Object.freeze(value); }
  return value;
}
function register(addon: Addon, migrationsDir?: string) {
  const { settings, ...metadata } = addonManifestSchema.parse(addon.manifest);
  // Zod contains functions and cannot be structured-cloned. Retain only its captured parser,
  // inside a frozen wrapper; clone all permission/identity/host metadata without shared references.
  const manifest = deepFreeze({ ...structuredClone(metadata), settings: { parse: settings.parse.bind(settings) } });
  return Object.freeze({ addon: Object.freeze({ manifest, jobs: Object.freeze({ ...addon.jobs }),
    ...(addon.pages ? { pages: Object.freeze({ ...addon.pages }) } : {}) }),
    migrationsDir: migrationsDir ?? resolve('modules/addons', manifest.id, 'drizzle') });
}
type RegisteredAddon = ReturnType<typeof register>;
const tests = new Map<string, RegisteredAddon>();
let production: RegisteredAddon[] | undefined;
export function registerAddonForTests(addon: Addon, migrationsDir: string): void {
  if (process.env.NODE_ENV !== 'test') throw new Error('Test-Registrierung nur in Tests');
  const registered = register(addon, migrationsDir);
  tests.set(registered.addon.manifest.id, registered);
}
export function registeredAddons() {
  production ??= addons.map(addon => register(addon));
  return [...production, ...tests.values()];
}
export function registerAddonTables(): void {
  for (const { addon } of registeredAddons()) for (const table of addon.manifest.tables) {
    registerUserTable({ table: table.name, match: { column: table.userColumn }, deleteOrder: 50, exchange: { section: `addons.${addon.manifest.id}.${table.name}` } });
  }
}
