import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../src/styles/site.css', import.meta.url), 'utf8');
const app = readFileSync(new URL('../../src/app/globals.css', import.meta.url), 'utf8');
test('the site copies all six roles, including weight, line height and tracking, from the app', () => {
  const declarations = [...app.matchAll(/(--text-(?:figure|title|section|body|small|note)(?:--[\w-]+)?):\s*([^;]+);/g)];
  assert.equal(declarations.length, 24);
  for (const [, name, value] of declarations) {
    assert.equal(css.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1], value, name);
  }
});
test('site font sizes use named roles and prose stays within 65 characters', () => {
  const sizes = [...css.matchAll(/font-size:\s*([^;}]+)/g)].map(match => match[1]);
  assert.ok(sizes.length > 0);
  for (const size of sizes) assert.match(size, /^var\(--text-(?:figure|title|section|body|small|note)\)$/);
  assert.doesNotMatch(css, /max-width:\s*(?:72|75)ch/);
  assert.doesNotMatch(css, /header,main,footer\{font-size/);
  assert.match(css, /strong,b,th\{font-weight:600/);
});
