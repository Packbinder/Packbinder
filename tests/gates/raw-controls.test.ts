import { globSync, readFileSync } from 'node:fs';
import { expect, expectTypeOf, test } from 'vitest';
import type { ComponentProps } from 'react';
import type { CheckInput } from '../../src/components/ui/radio';
import { checkRawControls, rawControls, RAW_EXCEPTIONS } from './raw-controls-rules';

const files = () => Object.fromEntries(globSync('src/{app,components/app}/**/*.tsx').filter(p => !/\.test\.tsx$/.test(p)).map(p => [p, readFileSync(p, 'utf8')]));

test('the interface uses the shared controls; every exception still has a reason and a use', () => {
  expect(Object.keys(files()).length).toBeGreaterThan(0);
  expect(checkRawControls(files())).toEqual([]);
  for (const reasons of Object.values(RAW_EXCEPTIONS)) for (const reason of Object.values(reasons)) expect(reason.length).toBeGreaterThan(0);
});

test.each([
  ['button', '<button type="button">x</button>', ['button']],
  ['text input', '<input name="q" />', ['input']],
  ['typed input', '<input type="file" />', ['input[type=file]']],
  ['textarea', '<textarea />', ['textarea']],
  ['select', '<select><option /></select>', ['select']],
  ['nested', '<Dialog><form><button /></form></Dialog>', ['button']],
])('gate finds a raw %s', (_label, code, found) => {
  expect(rawControls(`const a = ${code};`)).toEqual(found);
});

test.each([
  ['alias constant', "const B = 'button'; const a = <B />;", ['button']],
  ['conditional constant', "const C = x ? 'button' : 'a'; const a = <C />;", ['button']],
  ['template constant', 'const I = `input`; const a = <I />;', ['input']],
  ['constant with as const', "const B = 'button' as const; const a = <B />;", ['button']],
  ['constant with satisfies', "const B = 'button' satisfies string; const a = <B />;", ['button']],
  ['constant given to as', "const t = 'input'; const a = <Card as={t} />;", ['input']],
  ['constant given to createElement', "const t = 'select'; createElement(t);", ['select']],
  ['default of a destructured prop', "function F({ as: T = 'button' }) { return <T />; }", ['button']],
  ['default of a parameter', "function F(T = 'textarea') { return <T />; }", ['textarea']],
  ['as with as const', "<Card as={'button' as const} />;", ['button']],
  ['createElement', "createElement('select');", ['select']],
  ['React.createElement', "React.createElement('button', null);", ['button']],
  ['as attribute', '<Card as="button" />;', ['button']],
  ['as expression', "<Card as={'input'} />;", ['input']],
  ['as conditional', "<Card as={x ? 'textarea' : 'li'} />;", ['textarea']],
])('gate finds a raw control through %s', (_label, code, found) => {
  expect(rawControls(code)).toEqual(found);
});

// Nachprüfung #80: Umwege über Konstanten derselben Datei und über Exporte; die Datei, die sie nutzt, sieht den Wert nicht.
test.each([
  ['chain of constants', "const A = 'button'; const B = A; const a = <B />;", ['button']],
  ['chain with a cast', "const tag = 'input'; const T = tag as any; const a = <T />;", ['input']],
  ['chain over three', "const A = 'select'; const B = A; const C = B; const a = <C />;", ['select']],
  ['chain through as', "const A = 'button'; const B = A; const a = <Card as={B} />;", ['button']],
  ['chain through createElement', "const A = 'textarea'; const B = A; createElement(B);", ['textarea']],
  ['chain in a condition', "const A = 'input'; const C = x ? A : 'a'; const a = <C />;", ['input']],
  ['exported constant', "export const Tag = 'button';", ['button']],
  ['exported chain', "const A = 'input'; export const Tag = A;", ['input']],
  ['exported by name', "const Tag = 'select'; export { Tag };", ['select']],
  ['exported under another name', "const Tag = 'select'; export { Tag as Other };", ['select']],
  ['exported default', "const Tag = 'button'; export default Tag;", ['button']],
])('gate finds a raw control through %s', (_label, code, found) => {
  expect(rawControls(code)).toEqual(found);
});

test.each([
  "const type = 'button'; const a = <Button type={type} />;",
  "const A = 'button'; const type = A; const a = <Button type={type} />;",
  "const A = 'button'; const type = A;",
  "export const Tag = 'div';",
  "const A = 'div'; export const Tag = A;",
  "const A = B; const B = A; const a = <A />;",
  "const Other = Unknown; const a = <Other />;",
  "export const names = ['button'];",
])('gate allows data and unknown names: %s', code => {
  expect(rawControls(code)).toEqual([]);
});

test.each([
  '<Button type="submit" />',
  '<Input name="q" />',
  '<NativeSelect><option /></NativeSelect>',
  '<label htmlFor="x" />',
  '// <button>\nconst a = 1;',
  "const a = '<input />';",
  "const a = 'li'; const B = <Card as={a} />;",
  '<Card as="li" />;',
  '<Card as={Link} />;',
  "createElement('div');",
  "createElement(Button);",
  "other('button');",
  "const a = { kind: 'button' };",
  // Dieselben Wörter als Daten: keine Fundstelle, solange sie kein Element werden.
  "const type = 'button'; const a = <Button type={type} />;",
  "const mode = 'select';",
  "function F({ kind = 'input' }) { return <Field kind={kind} />; }",
  "function F(mode = 'select') { return mode; }",
  '<Button type="button" />;',
])('gate allows: %s', code => {
  expect(rawControls(code)).toEqual([]);
});

test('an unlisted element or type fails, a listed type passes, a stale exception fails', () => {
  const code = 'const a = <input type="file" />;';
  expect(checkRawControls({ 'a.tsx': code }, {})).toEqual(['a.tsx: rohes <input[type=file]>']);
  expect(checkRawControls({ 'a.tsx': code }, { 'a.tsx': { 'input[type=file]': 'Grund' } })).toEqual([]);
  expect(checkRawControls({ 'a.tsx': 'const a = <input type="text" />;' }, { 'a.tsx': { 'input[type=file]': 'Grund' } })).toEqual(['a.tsx: rohes <input[type=text]>', 'a.tsx: Ausnahme <input[type=file]> ohne Fundstelle']);
  expect(checkRawControls({ 'a.tsx': '<Input />' }, { 'a.tsx': { 'input[type=file]': 'Grund' } })).toEqual(['a.tsx: Ausnahme <input[type=file]> ohne Fundstelle']);
});

test('CheckInput only takes checkbox and radio', () => {
  expectTypeOf<ComponentProps<typeof CheckInput>['type']>().toEqualTypeOf<'checkbox' | 'radio' | undefined>();
});

test('hidden fields use the shared input, so no exception covers them', () => {
  expect(Object.values(RAW_EXCEPTIONS).flatMap(tags => Object.keys(tags))).not.toContain('input[type=hidden]');
});
