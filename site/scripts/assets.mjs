import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
const theme = JSON.parse(await readFile(new URL('../../modules/themes/calm/theme.json', import.meta.url)));
const declarations = mode => Object.entries(mode).map(([k,v]) => `--${k}: ${v};`).join('\n');
await mkdir('src/styles', {recursive:true});
await writeFile('src/styles/tokens.css', `:root {color-scheme: light dark; --radius: ${theme.radius}px;\n${declarations(theme.modes.light)}}\n@media(prefers-color-scheme:dark){:root{\n${declarations(theme.modes.dark)}}}`);
await mkdir('public/brand', {recursive:true});
for (const name of ['logo-hell.svg','logo-dunkel.svg','favicon.svg']) await copyFile(`../docs/design/logo/a-blaetter/${name}`, `public/brand/${name}`);
const { buildNotices } = await import('./notices.mjs');
await buildNotices();

await mkdir('public/catalog', {recursive:true});
await copyFile('../catalog/LICENSE-DATA.md', 'public/catalog/LICENSE-DATA.md');
