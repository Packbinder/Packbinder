import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { COLOR_TOKENS, parseThemeFile, type Theme } from '../../src/core/themes/format';

// DESIGN.md (Format google-labs-code/design.md) kann nicht auf theme.json verweisen; Quelle bleibt `calm`.
// Dieser Test hält beide gleich: Farben je Modus (dunkel mit Präfix `dark-`), Rundung, Abstand und Schrift.

type Tree = { [key: string]: string | Tree };

/** Liest die YAML-Teilmenge der DESIGN.md: verschachtelte Abbildungen über Einrückung, skalare Werte. */
function parseYaml(src: string): Tree {
  const root: Tree = {};
  const stack: { indent: number; node: Tree }[] = [{ indent: -1, node: root }];
  for (const line of src.split('\n')) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const m = /^( *)([^:]+):(?: (.*))?$/.exec(line);
    if (!m) throw new Error(`YAML-Zeile nicht lesbar: ${line}`);
    const indent = m[1].length;
    while (stack[stack.length - 1].indent >= indent) stack.pop();
    const parent = stack[stack.length - 1].node;
    if (m[2] in parent) throw new Error(`doppelter Schlüssel: ${m[2]}`);
    if (m[3] === undefined || m[3] === '') {
      const node: Tree = {};
      parent[m[2]] = node;
      stack.push({ indent, node });
    } else parent[m[2]] = m[3].replace(/^"(.*)"$/, '$1').replace(/^'(.*)'$/, '$1');
  }
  return root;
}

/** Front Matter und alle ```yaml-Blöcke, zusammengeführt; ein Schlüssel der obersten Ebene höchstens einmal (Spec). */
function designTokens(md: string): Tree {
  const blocks = [/^---\n([\s\S]*?)\n---\n/.exec(md)?.[1] ?? '', ...[...md.matchAll(/```yaml\n([\s\S]*?)```/g)].map(b => b[1])];
  const out: Tree = {};
  for (const b of blocks) for (const [k, v] of Object.entries(parseYaml(b))) {
    if (k in out) throw new Error(`Schlüssel ${k} mehrfach`);
    out[k] = v;
  }
  return out;
}

const md = readFileSync('DESIGN.md', 'utf8');
const tokens = designTokens(md);
const parsed = parseThemeFile(readFileSync('modules/themes/calm/theme.json'));
if (!parsed.ok) throw new Error('calm ungültig');
const calm: Theme = parsed.theme;
const group = (k: string) => tokens[k] as Record<string, string | Tree>;

test('DESIGN.md colours equal calm in both modes, nothing extra', () => {
  const expected: Record<string, string> = {};
  for (const t of COLOR_TOKENS) {
    expected[t] = calm.modes.light[t];
    expected[`dark-${t}`] = calm.modes.dark[t];
  }
  const colors = Object.fromEntries(Object.entries(group('colors')).map(([k, v]) => [k, String(v).toLowerCase()]));
  expect(colors).toEqual(expected);
});

test('DESIGN.md radius, spacing and font follow calm', () => {
  const r = group('rounded');
  expect(r.lg).toBe(`${calm.radius}px`);
  expect(r.sm).toBe(`${Math.round(calm.radius * 0.6)}px`);
  expect(r.md).toBe(`${Math.round(calm.radius * 0.8)}px`);
  expect(r.xl).toBe(`${Math.round(calm.radius * 1.4)}px`);
  expect(group('spacing').base).toBe(calm.density === 'compact' ? '3.6px' : '4px');
  const family = { inter: 'Inter', atkinson: 'Atkinson Hyperlegible', system: 'system-ui' }[calm.font];
  for (const [name, t] of Object.entries(group('typography'))) expect((t as Tree).fontFamily, name).toBe(family);
});

test('every component token reference resolves', () => {
  for (const [name, props] of Object.entries(group('components'))) for (const v of Object.values(props as Tree)) {
    const ref = /^\{([a-z]+)\.([a-z0-9-]+)\}$/.exec(String(v));
    if (ref) expect(group(ref[1])?.[ref[2]], `${name}: ${v}`).toBeDefined();
  }
});

test('app favicon is the generated favicon of the chosen direction and uses calm colours in both modes', () => {
  const icon = readFileSync('src/app/icon.svg', 'utf8');
  expect(icon).toBe(readFileSync('docs/design/logo/a-blaetter/favicon.svg', 'utf8'));
  for (const mode of ['light', 'dark'] as const) for (const t of ['primary', 'border'] as const) expect(icon).toContain(`fill="${calm.modes[mode][t]}"`);
});

test('BrandMark draws the generated paths of the chosen direction', () => {
  const svg = readFileSync('docs/design/logo/a-blaetter/zeichen-einfarbig.svg', 'utf8');
  const brand = readFileSync('src/components/app/brand.tsx', 'utf8').replace(/'\s*\+\s*'/g, '');
  const paths = [...svg.matchAll(/ d="([^"]+)"/g)].map(m => m[1]);
  expect(paths).toHaveLength(3);
  for (const d of paths) expect(brand).toContain(`'${d}'`);
});

test('Bestandsbuch typography matches the CSS scale in every role', () => {
  const css = readFileSync('src/app/globals.css', 'utf8');
  expect(Object.keys(group('typography'))).toEqual(['figure', 'title', 'section', 'body', 'small', 'note', 'wordmark']);
  for (const [name, definition] of Object.entries(group('typography'))) {
    if (name === 'wordmark') continue;
    for (const [key, suffix] of Object.entries({ fontSize: '', lineHeight: '--line-height', fontWeight: '--font-weight', letterSpacing: '--letter-spacing' })) {
      expect(css, `${name}.${key}`).toContain(`--text-${name}${suffix}: ${(definition as Tree)[key]};`);
    }
  }
});
