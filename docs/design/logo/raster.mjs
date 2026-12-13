// Rasterfassungen des Logos (TCG-1) für die App: favicon.ico (16 und 32 px, Favicon-Fassung hell) und
// apple-icon.png (180 px, deckender Grund aus calm). Aufruf im App-Checkout nach `uv run docs/design/logo/erzeugen.py`:
//   node docs/design/logo/raster.mjs
import { chromium } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';

const dir = 'docs/design/logo/a-blaetter';
const theme = JSON.parse(readFileSync('modules/themes/calm/theme.json', 'utf8'));
const dataUrl = file => `data:image/svg+xml;base64,${readFileSync(`${dir}/${file}`).toString('base64')}`;

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
async function render(html, size, transparent) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<!doctype html><html><body style="margin:0">${html}</body></html>`);
  await page.waitForLoadState('load');
  return page.screenshot({ omitBackground: transparent, clip: { x: 0, y: 0, width: size, height: size } });
}
const png = {};
for (const size of [16, 32]) png[size] = await render(`<img src="${dataUrl('favicon-hell.svg')}" width="${size}" height="${size}" style="display:block">`, size, true);
const apple = await render(`<div style="width:180px;height:180px;display:grid;place-items:center;background:${theme.modes.light.background}">`
  + `<img src="${dataUrl('zeichen-hell.svg')}" width="120" height="120" style="display:block"></div>`, 180, false);
await browser.close();

// ICO mit PNG-Einträgen: Kopf (6 Byte), je Bild ein Verzeichniseintrag (16 Byte), danach die PNG-Daten.
const images = [16, 32].map(size => ({ size, data: png[size] }));
const head = Buffer.alloc(6 + 16 * images.length);
head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(images.length, 4);
let offset = head.length;
images.forEach(({ size, data }, i) => {
  const at = 6 + 16 * i;
  head.writeUInt8(size, at); head.writeUInt8(size, at + 1); head.writeUInt8(0, at + 2); head.writeUInt8(0, at + 3);
  head.writeUInt16LE(1, at + 4); head.writeUInt16LE(32, at + 6); head.writeUInt32LE(data.length, at + 8); head.writeUInt32LE(offset, at + 12);
  offset += data.length;
});
writeFileSync('src/app/favicon.ico', Buffer.concat([head, ...images.map(i => i.data)]));
writeFileSync('src/app/apple-icon.png', apple);
console.log('src/app/favicon.ico, src/app/apple-icon.png');
