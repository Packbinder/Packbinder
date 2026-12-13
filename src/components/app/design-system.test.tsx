import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { Package } from 'lucide-react';
import { expect, test } from 'vitest';
import de from '../../../messages/de.json';
import { PageHeader, Section } from './page-header';
import { EmptyState, ErrorState, ListSkeleton } from './states';
import { FormAlert } from './form-alert';

test('page hierarchy uses the scale and wraps long names', () => {
  const out = renderToStaticMarkup(<><PageHeader title={'Karte '.repeat(20)} /><Section title="Abschnitt">Inhalt</Section></>);
  expect(out).toContain('text-title');
  expect(out).toContain('break-words');
  expect(out).toContain('min-w-0');
  expect(out).toContain('text-section');
});
test('empty states have no box or decoration; error and loading retain semantics', () => {
  const empty = renderToStaticMarkup(<EmptyState icon={Package} title="Leer" body="Text" />);
  expect(empty).not.toMatch(/border|<svg|text-center/);
  const out = renderToStaticMarkup(<NextIntlClientProvider locale="de" messages={de}><ErrorState title="Fehler" /><ListSkeleton /><FormAlert code="unknown" id="failure" /></NextIntlClientProvider>);
  expect(out).toContain('data-slot="alert"');
  expect(out).toContain('aria-busy="true"');
  expect(out).toContain('tabindex="-1"');
  expect(out).toContain('id="failure"');
});

test('responsive lists are rows with a hairline, without card wrappers', async () => {
  const { Tile, TableCard } = await import('../ui/responsive-list');
  const out = renderToStaticMarkup(<><Tile>Zeile</Tile><TableCard caption="Liste"><tbody><tr><td>Wert</td></tr></tbody></TableCard></>);
  expect(out).not.toContain('data-slot="card"');
  expect(out).toContain('border-b');
});
test('the UI consistently uses the six named font sizes', async () => {
  const { globSync, readFileSync } = await import('node:fs');
  const violations = globSync('src/{app,components}/**/*.tsx').filter(p => !p.endsWith('.test.tsx')).flatMap(p => [...readFileSync(p, 'utf8').matchAll(/\btext-(?:xs|sm|base|lg|xl|[2-9]xl)\b|text-\[[^\]]+\]/g)].map(m => `${p}: ${m[0]}`));
  expect(violations).toEqual([]);
});

test('cards use the shared five-unit inner spacing by default', async () => {
  const { Card } = await import('../ui/card');
  expect(renderToStaticMarkup(<Card>Formular</Card>)).toMatch(/class="[^"]*\bp-5\b/);
});

test('settings panels keep the shared padding and readable descriptions', async () => {
  const { Panel } = await import('./settings-panels');
  const out = renderToStaticMarkup(<Panel title="Konto" description="Erklärung">Formular</Panel>);
  expect(out).not.toMatch(/md:p-6/);
  expect(out).toContain('max-w-prose');
});

test('the approved direction limits shadows and removes duplicated icons from submit labels', async () => {
  const { globSync, readFileSync } = await import('node:fs');
  const files = globSync('src/{app,components}/**/*.tsx').filter(p => !p.endsWith('.test.tsx'));
  expect(files.filter(p => /\bshadow-(?:sm|md|lg|xl|2xl)\b/.test(readFileSync(p, 'utf8')))).toEqual([]);
  expect(files.filter(p => /submit=\{<>\s*<[A-Z]\w* aria-hidden/.test(readFileSync(p, 'utf8')))).toEqual([]);
});
