import { globSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

// Spec §4.3, Plan M5d: In die Seite kommen nur bekannte CSS-Variablen mit normalisierten Werten (themeCss); Namen und
// andere Texte eines Themes werden nie in HTML oder CSS eingesetzt, nur als Text gerendert.
const sources = () => globSync('{src,modules}/**/*.{ts,tsx}').filter(p => !/\.test\.tsx?$/.test(p));
const LAYOUT = 'src/app/[locale]/layout.tsx';

test('raw HTML only in the document layout, and only for theme CSS', () => {
  expect(sources().filter(p => readFileSync(p, 'utf8').includes('dangerouslySetInnerHTML'))).toEqual([LAYOUT]);
  const layout = readFileSync(LAYOUT, 'utf8');
  expect(layout.match(/dangerouslySetInnerHTML=\{\{ __html: ([^}]+) \}\}/g)).toEqual(['dangerouslySetInnerHTML={{ __html: css }}']);
  expect(layout).toMatch(/const css = shippedThemes\(\)\.map\(themeCss\)\.join\(''\) \+ look\.css;/);
});
test('themeCss is called only by the theme core and the layout', () => {
  const callers = sources().filter(p => /themeCss\b/.test(readFileSync(p, 'utf8')));
  expect(callers.sort()).toEqual([LAYOUT, 'src/core/themes/format.ts', 'src/core/themes/themes.ts'].sort());
});
test('theme names never reach attributes, styles or CSS', () => {
  const offenders = sources().filter(p => p.startsWith('src/app') || p.startsWith('src/components')).flatMap(p => {
    const text = readFileSync(p, 'utf8');
    return [...text.matchAll(/(?:style|className|href|src|content|__html|title|aria-label|alt|placeholder)=\{[^}]*\.name(?:\.|\[)/g)].map(m => `${p}: ${m[0]}`);
  });
  expect(offenders).toEqual([]);
});
