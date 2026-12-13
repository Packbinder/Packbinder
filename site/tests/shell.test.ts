import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
test('calm tokens, local assets and paired static landing routes', () => {
 const theme = JSON.parse(readFileSync('../modules/themes/calm/theme.json','utf8'));
 const css = readFileSync('src/styles/tokens.css','utf8');
 for (const mode of Object.values(theme.modes) as Record<string,string>[]) for (const [k,v] of Object.entries(mode)) assert.ok(css.includes(`--${k}: ${v}`));
 for (const lang of ['de','en']) {
 const html = readFileSync(`dist/${lang}/index.html`,'utf8');
 assert.match(html, new RegExp(`lang="${lang}"`));
 assert.match(html, /href="#content"/);
 assert.doesNotMatch(html, /(?:src|url)=["']https?:/);
 }
});
