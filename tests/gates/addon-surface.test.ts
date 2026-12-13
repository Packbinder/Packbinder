import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, test } from 'vitest';
import { useTmpDir } from '../helpers/tmp';
import { checkAddonSurface } from './addon-surface-rules';
import { checkUserScopeRules } from './user-scope-rules';
const tmp = useTmpDir();
test('addons and test-addon use only public surface', () => {
  expect(checkAddonSurface(resolve('.'))).toEqual([]);
});
test.each(['file', 'directory', 'broken', 'base'])('gate rejects addon symlinks: %s', kind => {
  const root = tmp(); const outside = tmp(); mkdirSync(join(root, 'modules/addons/good'), { recursive: true });
  writeFileSync(join(outside, 'bad.ts'), "fetch('https://example.test')");
  if (kind === 'base') { mkdirSync(join(root, 'tests/fixtures'), { recursive: true }); symlinkSync(outside, join(root, 'tests/fixtures/addons')); }
  else symlinkSync(kind === 'directory' ? outside : kind === 'broken' ? join(outside, 'missing') : join(outside, 'bad.ts'), join(root, 'modules/addons/good/link'));
  expect(checkAddonSurface(root).some(p => p.includes('Symlink'))).toBe(true);
});
test('gate permits addon imports from register index', () => {
  const root = tmp(); mkdirSync(join(root, 'modules/addons/good'), { recursive: true });
  writeFileSync(join(root, 'modules/addons/index.ts'), "import { good } from './good'; export const addons = [good];");
  writeFileSync(join(root, 'modules/addons/good/index.ts'), 'export const good = {};');
  expect(checkAddonSurface(root)).toEqual([]);
});
test.each(['const r = require; const r2 = r;', 'const r2 = module.require;'])('gate rejects require aliases: %s', alias => {
  const root = tmp(); mkdirSync(join(root, 'modules/addons/good'), { recursive: true });
  writeFileSync(join(root, 'modules/addons/good/index.ts'), `${alias} r2('../../../src/core/db/client');`);
  expect(checkAddonSurface(root).length).toBeGreaterThan(0);
});
test.each([
  "import { createAddonApi as factory } from '../../../src/core/addons/public';",
  "export { createAddonApi } from '../../../src/core/addons/public';",
  "import * as surface from '../../../src/core/addons/public'; surface.createAddonApi('other', { userId: 'victim' });",
  "const surface = import('../../../src/core/addons/public');",
  "import { createAddonApi } from '../../../src/core/addons/host';",
  "import type { createAddonApi } from '../../../src/core/addons/public';",
  "type Factory = typeof import('../../../src/core/addons/host').createAddonApi;",
])('P1: gate rejects addon API factories and runtime public imports: %s', code => {
  const root = tmp(); mkdirSync(join(root, 'modules/addons/bad'), { recursive: true });
  writeFileSync(join(root, 'modules/addons/bad/index.ts'), code);
  expect(checkAddonSurface(root).length).toBeGreaterThan(0);
});
test('public surface permits only type declarations needed by addons', () => {
  const root = tmp(); mkdirSync(join(root, 'modules/addons/good'), { recursive: true });
  writeFileSync(join(root, 'modules/addons/good/index.ts'), "import type { AddonApi } from '../../../src/core/addons/public'; import { type Addon } from '../../../src/core/addons/public'; export type { AddonManifest } from '../../../src/core/addons/public';");
  expect(checkAddonSurface(root)).toEqual([]);
});
test.each([
  "import {getRuntime} from '../../../src/core/runtime'; getRuntime()",
  "import * as db from '../../../src/core/db/client';",
  "fetch('https://example.test')", "globalThis.fetch('https://example.test')",
  "const f = fetch; f('https://example.test')", "const g = globalThis; g['fetch']('https://example.test')",
  "const x = import('../../../src/core/db/client')", "const x = import(process.env.MODULE!)",
  "export * from '../../../src/core/runtime'", "import fs from 'node:fs'", "import fs = require('node:fs')",
])('gate rejects getRuntime, db import, global fetch: %s', code => {
  const root = tmp(); mkdirSync(join(root, 'modules/addons/bad'), { recursive: true });
  writeFileSync(join(root, 'modules/addons/bad/index.ts'), code);
  expect(checkAddonSurface(root).length).toBeGreaterThan(0);
});
test('transitive barrels, dynamic imports and instance subdirectories protected', () => {
  const root = tmp();
  for (const [path, code] of Object.entries({
    'src/core/userdata/instance/nested/leak.ts': 'export function leak() {}',
    'src/core/barrel.ts': "export * from './userdata/instance/nested/leak'",
    'src/core/barrel2.ts': "export * from './barrel'",
    'src/app/static.ts': "import {leak} from '../core/barrel2'",
    'src/app/dynamic.ts': "const x = import('../core/barrel2')",
    'src/core/addons/leak.ts': "import {leak} from '../barrel2'",
  })) { mkdirSync(join(root, path, '..'), { recursive: true }); writeFileSync(join(root, path), code); }
  const problems = checkUserScopeRules(root);
  for (const file of ['src/app/static.ts', 'src/app/dynamic.ts', 'src/core/addons/leak.ts']) expect(problems).toContain(`${file}: Instanz-Schicht nur aus dem Kern ohne Addons importierbar`);
  expect(problems.some(p => p.includes('nested/leak.ts: leak braucht'))).toBe(true);
});

test('gate covers JavaScript addons too', () => {
  const root = tmp(); mkdirSync(join(root, 'modules/addons/bad'), { recursive: true });
  writeFileSync(join(root, 'modules/addons/bad/index.js'), "fetch('https://example.test')");
  expect(checkAddonSurface(root).length).toBeGreaterThan(0);
});

test('promotion and default re-exports cannot bypass instance boundary', () => {
  const root = tmp();
  for (const [path, code] of Object.entries({
    'src/core/catalog/promote.ts': 'export function promoteOwnProduct(tx: Db) {}',
    'src/core/userdata/instance/private.ts': 'export default function privateData(tx: Db) {}',
    'src/core/default-barrel.ts': "import privateData from './userdata/instance/private'; export default privateData;",
    'src/app/promotion.ts': "const x = import('../core/catalog/promote')",
    'src/app/barrel.ts': "import privateData from '../core/default-barrel'",
  })) { mkdirSync(join(root, path, '..'), { recursive: true }); writeFileSync(join(root, path), code); }
  const problems = checkUserScopeRules(root);
  for (const file of ['src/app/promotion.ts', 'src/app/barrel.ts']) expect(problems).toContain(`${file}: Instanz-Schicht nur aus dem Kern ohne Addons importierbar`);
});
