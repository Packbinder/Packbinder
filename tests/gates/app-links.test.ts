import { globSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import ts from 'typescript';
import { routing } from '../../src/i18n/routing';
import config from '../../next.config';

const paths = Object.keys(routing.pathnames);

test('every translated route has a page and every page has a translated route', () => {
  // glob treats brackets as patterns; use the full tree and filter the locale prefix instead.
  const actual = globSync('src/app/**/page.tsx').filter(p => p.startsWith('src/app/[locale]/')).map(p => p.replace('src/app/[locale]', '').replace(/\/\([^/]+\)/g, '').replace(/\/page.tsx$/, '') || '/');
  expect(actual.sort()).toEqual([...paths].sort());
});
test('literal links, pathname objects and redirects use registered internal routes', () => {
  const errors: string[] = [];
  for (const file of globSync('src/{app,components}/**/*.{ts,tsx}').filter(p => !p.includes('.test.'))) {
    const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
    const check = (value: string) => {
      if (value.startsWith('/') && !value.startsWith('/api/') && !value.startsWith('//') && !paths.includes(value.split(/[?#]/)[0])) errors.push(`${file}: ${value}`);
    };
    function visit(node: ts.Node) {
      if (ts.isJsxAttribute(node) && node.name.getText(source) === 'href' && node.initializer && ts.isStringLiteral(node.initializer)) check(node.initializer.text);
      if (ts.isPropertyAssignment(node) && ['href', 'pathname'].includes(node.name.getText(source)) && ts.isStringLiteral(node.initializer)) check(node.initializer.text);
      if (ts.isCallExpression(node) && /^(redirect|router\.(replace|push))$/.test(node.expression.getText(source)) && node.arguments[0] && ts.isStringLiteral(node.arguments[0])) check(node.arguments[0].text);
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  expect(errors).toEqual([]);
});
test('legacy redirects end at translated routes', async () => {
  const localized = routing.locales.flatMap(locale => Object.values(routing.pathnames).map(p => `/${locale}${typeof p === 'string' ? p : p[locale]}`.replace(/\/$/, '')));
  for (const redirect of await config.redirects!()) {
    const destination = redirect.destination.replace(/:\w+\+/g, '[...path]').replace(':addon', '[addon]');
    expect(localized, redirect.destination).toContain(destination);
  }
});
