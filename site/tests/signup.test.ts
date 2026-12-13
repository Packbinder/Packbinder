import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('signup links follow the explicit build switch in both languages', () => {
  for (const [locale, path] of [['de', 'registrieren'], ['en', 'sign-up']]) {
    const html = readFileSync(`dist/${locale}/index.html`, 'utf8');
    const link = `https://app.packbinder.com/${locale}/${path}`;
    assert.equal(html.includes(`href="${link}"`), process.env.SITE_APP_SIGNUP === 'on');
  }
});
