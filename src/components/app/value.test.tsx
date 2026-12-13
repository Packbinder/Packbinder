import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import de from '../../../messages/de.json';
import { KpiPanel, MaybeMoney, Money, TotalsHero, type Totals } from './value';
import { ValueTile } from './value-tile';

// Plan M5 „Nie 0 €“: Eine Summe ohne bewertetes Stück zeigt „kein Wert“, nie 0,00 €.
const none: Totals = { valueMinor: null, marketMinor: 0, fallbackMinor: 0, fallbackPieces: 0, withoutValue: 3, costMinor: 1200, differenceMinor: null, comparablePieces: 0, pieces: 3, priceDay: '2026-10-21', currency: 'EUR' };
const html = (node: ReactNode) => renderToStaticMarkup(<NextIntlClientProvider locale="de" messages={de} timeZone="UTC">{node}</NextIntlClientProvider>);

test.each([
  ['TotalsHero', <TotalsHero key="h" total={none} cards={none} sealed={none} />],
  ['KpiPanel', <KpiPanel key="k" title="x" totals={[none]} />],
  ['ValueTile', <ValueTile key="t" title="x" totals={[none]} />],
])('%s shows no value instead of 0 €', (_name, node) => {
  const out = html(node);
  expect(out).toContain('kein Wert');
  expect(out).not.toMatch(/(?<![\d.])0,00\s€/);
});

// Spec §12 Punkt 8: Quelle aus → kein Marktanteil in der Aufschlüsselung, nie „Marktwert 0,00 €“; der Kaufpreis-Ersatz bleibt.
const sourceOff: Totals = { valueMinor: 500, marketMinor: 0, fallbackMinor: 500, fallbackPieces: 2, withoutValue: 1, costMinor: 500, differenceMinor: 0, comparablePieces: 2, pieces: 3, priceDay: null, hints: ['source-off'], currency: 'EUR' };
test.each([
  ['TotalsHero', <TotalsHero key="h" total={sourceOff} cards={sourceOff} sealed={sourceOff} />],
  ['KpiPanel', <KpiPanel key="k" title="x" totals={[sourceOff]} />],
  ['ValueTile', <ValueTile key="t" title="x" totals={[sourceOff]} />],
])('%s with the source off shows no market share', (_name, node) => {
  const out = html(node);
  expect(out).not.toContain('Marktwert');
  expect(out).toMatch(/Kaufpreis-Ersatz <span[^>]*>5,00\s€/);
});

test('with market pieces the composition shows the market share', () => {
  const out = html(<ValueTile title="x" totals={[{ ...sourceOff, valueMinor: 1700, marketMinor: 1200, pieces: 4, hints: [] }]} />);
  expect(out).toMatch(/Marktwert <span[^>]*>12,00\s€/);
});

// Spec Privatmodus §3: Betrag bleibt im Dokument, das Verdecken macht das CSS; Screenreader hören „verdeckt“. Marktwerte sind nicht betroffen.
test('a sensitive amount carries the marks for the cover and the words for screen readers, a normal one stays as it was', () => {
  const out = html(<><Money minor={1200} currency="EUR" sensitive /><MaybeMoney minor={500} currency="EUR" /></>);
  expect(out.match(/data-sensitive(?=[ =>])/g)).toHaveLength(1);
  expect(out).toContain('data-sensitive-value');
  expect(out).toContain('data-sensitive-cover');
  expect(out).toContain('verdeckt');
  expect(html(<MaybeMoney minor={null} currency="EUR" sensitive />)).not.toContain('data-sensitive');
});

const mixed: Totals = { ...none, valueMinor: 2000, marketMinor: 1500, fallbackMinor: 500, fallbackPieces: 1, withoutValue: 0, costMinor: 1000, differenceMinor: 1000, pieces: 2 };
test.each([
  ['TotalsHero', <TotalsHero key="h" total={mixed} cards={mixed} sealed={mixed} />],
  ['KpiPanel', <KpiPanel key="k" title="x" totals={[mixed]} />],
  ['ValueTile', <ValueTile key="t" title="x" totals={[mixed]} />],
])('%s covers cost and difference, keeps the total, and hides the split into market and purchase fallback', (_name, node) => {
  const out = html(node);
  const covered = [...out.matchAll(/data-sensitive-value[^>]*>([^<]*)</g)].map(m => m[1].replace(/\s/g, ' '));
  expect(covered).toEqual(expect.arrayContaining(['10,00 €', '+10,00 €']));
  expect(covered).not.toContain('20,00 €');
  if (_name !== 'ValueTile') expect(out.match(/data-sensitive-block/g)!.length).toBeGreaterThanOrEqual(3);
});

// Gegenlesen #80: Eine Summe ganz aus Kaufpreis-Ersatz ist der Einstand; sie wird verdeckt. Mit Marktanteil bleibt der Gesamtwert sichtbar.
const onlyFallback: Totals = { ...mixed, valueMinor: 2500, marketMinor: 0, fallbackMinor: 2500, fallbackPieces: 1, costMinor: 2500, differenceMinor: 0 };
const coveredAmounts = (out: string) => [...out.matchAll(/data-sensitive-value[^>]*>([^<]*)</g)].map(m => m[1].replace(/\s/g, ' '));
test.each([
  ['TotalsHero', (t: Totals) => <TotalsHero key="h" total={t} cards={t} sealed={t} />],
  ['KpiPanel', (t: Totals) => <KpiPanel key="k" title="x" totals={[t]} />],
  ['ValueTile', (t: Totals) => <ValueTile key="t" title="x" totals={[t]} />],
])('%s covers a value made of the purchase fallback only, not one with a market share', (_name, node) => {
  // In der Probe ist der Einstand derselbe Betrag: gezählt wird der Wert, nicht der Einstand.
  const count = (out: string, amount: string) => coveredAmounts(out).filter(a => a === amount).length;
  const fallback = { ...onlyFallback, costMinor: 1000, differenceMinor: 1500 };
  expect(count(html(node(fallback)), '25,00 €')).toBeGreaterThanOrEqual(1);
  expect(count(html(node({ ...fallback, marketMinor: 100, fallbackMinor: 2400 })), '25,00 €')).toBe(0);
});
