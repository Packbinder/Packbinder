import { globSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { ARBITRARY_EXCEPTIONS, checkArbitrary } from './ui-arbitrary-rules';

test.each([
  '<div className="py-[72px]" />',
  '<div className="py-(--x)" />',
  '<div className="max-w-(--w)" />',
  '<div className="h-(length:--h)" />',
  '<div className="md:py-(--x)" />',
  '<p className="text-[0.6rem]" />',
  'const cls = `md:py-[72px] ${ok ? "p-4" : "p-5"}`;',
  '<p className="[font-size:0.6rem]" />',
  '<p className="text-(length:--size)" />',
  '<p style={{fontSize: 10}} />',
  '<p style={{fontSize}} />',
  '<text fontSize={10}>Text</text>',
  '<p style={{"--text-title": "4rem"}} />',
  '<p className="[--text-title:4rem]" />',
])('new values and free font sizes are rejected: %s', code => {
  expect(checkArbitrary({ 'a.tsx': code }, {})).not.toEqual([]);
});
test.each([
  '<div className="data-[state=open]:py-4" />',
  '<div className="has-[>svg]:gap-3" />',
  '<div className="aria-[expanded=true]:border-border" />',
  '<p className="text-body text-foreground md:text-title" />',
  'const property = "fontSize";',
])('selectors and named tokens pass: %s', code => {
  expect(checkArbitrary({ 'a.tsx': code }, {})).toEqual([]);
});
test('CSS font declarations use named roles, not another free size', () => {
  expect(checkArbitrary({ 'a.css': '.label { font-size: 10px; }' }, {})).not.toEqual([]);
  expect(checkArbitrary({ 'a.css': '.label { font-size: var(--text-note); }' }, {})).toEqual([]);
});
test('font sizes cannot be exempted', () => {
  expect(checkArbitrary({ 'a.tsx': '<p className="text-[0.6rem]" />' }, { 'a.tsx': { 'text-[0.6rem]': 'Kein zulässiger Grund.' } }).some(e => e.includes('Schrift'))).toBe(true);
});
test('shorthand geometry can be pinned with a reason, font sizes cannot', () => {
  expect(checkArbitrary({ 'a.tsx': '<p className="h-(length:--h)" />' }, { 'a.tsx': { 'h-(length:--h)': 'Höhe des Ankers.' } })).toEqual([]);
  expect(checkArbitrary({ 'a.tsx': '<p className="text-(length:--size)" />' }, { 'a.tsx': { 'text-(length:--size)': 'Kein zulässiger Grund.' } }).some(e => e.includes('Schrift'))).toBe(true);
});
test('exceptions need a reason and a real occurrence, not a comment', () => {
  expect(checkArbitrary({ 'a.tsx': '<p className="h-[44px]" />' }, { 'a.tsx': { 'h-[44px]': 'Touch-Ziel unabhängig von der Dichte.' } })).toEqual([]);
  expect(checkArbitrary({ 'a.tsx': '<p className="h-[44px]" />' }, { 'a.tsx': { 'h-[44px]': '' } })).not.toEqual([]);
  expect(checkArbitrary({ 'a.tsx': '// h-[44px]\nconst cls="h-11";' }, { 'a.tsx': { 'h-[44px]': 'Touch-Ziel.' } })).not.toEqual([]);
  expect(checkArbitrary({}, { 'a.tsx': { 'h-[44px]': 'Touch-Ziel.' } })).not.toEqual([]);
});
test('the application has only pinned geometry and no free font sizes', () => {
  const files = Object.fromEntries(globSync('src/{app,components}/**/*.{tsx,ts,css}').filter(p => !/\.test\.tsx?$/.test(p)).map(p => [p, readFileSync(p, 'utf8')]));
  expect(Object.keys(files).length).toBeGreaterThan(0);
  expect(checkArbitrary(files, ARBITRARY_EXCEPTIONS)).toEqual([]);
});
