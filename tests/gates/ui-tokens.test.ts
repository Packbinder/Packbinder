import { globSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { checkTokensOnly } from './ui-tokens-rules';

const files = () => globSync('src/{app,components}/**/*.{ts,tsx,css}').filter(p => !/\.test\.tsx?$/.test(p));
test('ui uses theme tokens only', () => {
  expect(files().length).toBeGreaterThan(0);
  expect(files().flatMap(p => checkTokensOnly(readFileSync(p, 'utf8')).map(e => `${p}: ${e}`))).toEqual([]);
});
test.each([
  ['hex', "<div style={{ color: '#ff0000' }} />", ['#ff0000']],
  ['short hex', 'a { color: #fff; }', ['#fff']],
  ['rgb', "const c = 'rgb(0 0 0)';", ['rgb(']],
  ['hsl', 'hsl(10 20% 30%)', ['hsl(']],
  ['oklch', 'oklch(0.5 0.1 200)', ['oklch(']],
  ['white text', 'className="text-white"', ['text-white']],
  ['black overlay', 'className="bg-black/50"', ['bg-black/50']],
  ['palette', 'className="hover:border-gray-200 text-red-600"', ['border-gray-200', 'text-red-600']],
])('gate rejects %s', (_l, code, found) => {
  expect(checkTokensOnly(code)).toEqual(found);
});
test.each([
  'className="bg-foreground/50 text-muted-foreground border-border ring-ring"',
  "const color = 'var(--chart-1)';",
  'href="#main"',
  'className="bg-transparent text-current"',
])('gate allows tokens: %s', code => {
  expect(checkTokensOnly(code)).toEqual([]);
});
test.each([
  ['newer palette', 'className="text-mauve-500 bg-olive-200 border-mist-300 ring-taupe-400"', ['text-mauve-500', 'bg-olive-200', 'border-mist-300', 'ring-taupe-400']],
  ['drop shadow', 'className="drop-shadow-red-500 text-shadow-black"', ['drop-shadow-red-500', 'text-shadow-black']],
])('gate rejects %s', (_l, code, found) => {
  expect(checkTokensOnly(code)).toEqual(found);
});
