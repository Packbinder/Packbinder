import { globSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { checkPricePointAccess } from './price-point-rules';

// Lese- und Schreibzugriffe auf `price_point` nur im Altadapter und im Umzug (docs/architektur/preise.md). Die Tabelle selbst
// definieren das Schema und das Instanzregister (Klassifizierung), beide ohne Zugriff.
const ALLOWED = new Set([
  'src/core/pricing/store/legacy.ts', 'src/core/pricing/store/migrate.ts', 'src/core/db/prices/migrate.ts',
  'src/core/db/schema/pricing.ts', 'src/core/userdata/registry.ts',
]);

test('only the legacy adapter and the move touch price_point', () => {
  const files = [...globSync('src/**/*.{ts,tsx}'), ...globSync('scripts/**/*.{ts,mts}'), ...globSync('modules/**/*.{ts,tsx}')].filter(p => !/\.test\.tsx?$/.test(p));
  expect(files.length).toBeGreaterThan(100);
  expect(files.filter(p => !ALLOWED.has(p)).flatMap(p => checkPricePointAccess(readFileSync(p, 'utf8')).map(hit => `${p}: ${hit}`))).toEqual([]);
});

test('gate finds Drizzle reads, raw SQL and template SQL, but not comments or other names', () => {
  expect(checkPricePointAccess("import { pricePoint } from 'x'; db.select().from(pricePoint).all();")).toEqual(['pricePoint', 'pricePoint']);
  expect(checkPricePointAccess("db.prepare('SELECT * FROM price_point').all();")).toEqual(["'SELECT * FROM price_point'"]);
  expect(checkPricePointAccess('const t = `DELETE FROM price_point WHERE day = ${d}`;')).toEqual(["'DELETE FROM price_point WHERE day = '"]);
  expect(checkPricePointAccess("// price_point\nconst pricePoints = 1; const s = 'price_points_x';")).toEqual([]);
});
