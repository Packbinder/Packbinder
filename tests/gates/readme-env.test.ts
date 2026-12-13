import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { loadConfig } from '../../src/core/config';

// Plan M6 R4.3: Die Konfigurationstabelle beider READMEs nennt genau die Variablen, die `loadConfig` liest; keine fehlt,
// keine ist veraltet. Gelesen wird über einen Proxy, damit auch bedingte Zugriffe (`env.BETTER_AUTH_SECRET ? …`) zählen.
function configVariables() {
  const read = new Set<string>();
  loadConfig(new Proxy<Record<string, string | undefined>>({}, { get: (_, name) => { if (typeof name === 'string') read.add(name); return undefined; } }));
  return [...read].sort();
}

function tableVariables(file: string, heading: string) {
  const markdown = readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');
  const section = markdown.split(/^## /m).find(part => part.startsWith(`${heading}\n`));
  if (!section) throw new Error(`${file}: Abschnitt „## ${heading}“ fehlt`);
  return [...section.matchAll(/^\| `([A-Z][A-Z0-9_]*)` \|/gm)].map(match => match[1]).sort();
}

test('loadConfig reads the operator variables', () => {
  expect(configVariables()).toEqual(expect.arrayContaining(['BASE_URL', 'CATALOG_URL', 'DATA_DIR', 'MAIL_FROM', 'TZ']));
});

test.each([['README.md', 'Configuration'], ['README.de.md', 'Konfiguration']])('%s lists exactly the variables loadConfig reads', (file, heading) => {
  expect(tableVariables(file, heading)).toEqual(configVariables());
});
