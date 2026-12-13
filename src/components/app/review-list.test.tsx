import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';
import de from '../../../messages/de.json';
import en from '../../../messages/en.json';
vi.mock('@/i18n/navigation', () => ({ useRouter: () => ({ refresh() {}, replace() {} }) }));
import { ReviewList, ReviewOutcome, type ReviewRow } from './review-list';

const html = (node: ReactNode, locale: 'de' | 'en' = 'de') =>
  renderToStaticMarkup(<NextIntlClientProvider locale={locale} messages={locale === 'de' ? de : en} timeZone="UTC">{node}</NextIntlClientProvider>);
const text = (out: string) => out.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const noop = async () => ({ ok: true as const, data: { outcome: 'recorded' as const } });

const rows: ReviewRow[] = [
  { id: 'u_1', subjectKind: 'own_product', kind: 'sealed', name: 'Synthetic Box', game: 'Demo', category: 'Booster', set: null, number: null, releaseDate: null },
  { id: 'cand-1', subjectKind: 'candidate', kind: 'card', name: '', game: 'Demo', category: null, set: 'S1', number: '7', releaseDate: null },
];

test('review rows show what was entered, a confirm button each, and a name fallback', () => {
  const plain = text(html(<ReviewList rows={rows} confirm={noop} />));
  expect(plain).toContain('Synthetic Box');
  expect(plain).toContain('Demo, Booster');
  expect(plain).toContain('Demo, S1 7');
  expect(plain).toContain('ohne Namen');
  expect(plain.match(/Bestätigen/g)?.length).toBeGreaterThanOrEqual(2);
});

test('empty list says so', () => {
  expect(text(html(<ReviewList rows={[]} confirm={noop} />))).toContain('Nichts zu prüfen');
});

test.each([['promoted', 'im Katalog'], ['merged', 'zusammengeführt'], ['needs-admin', 'Admin'], ['recorded', 'gezählt']] as const)(
  'outcome %s has its own message in both languages', (outcome, part) => {
    expect(text(html(<ReviewOutcome outcome={outcome} />))).toContain(part);
    expect(text(html(<ReviewOutcome outcome={outcome} />, 'en')).trim().length).toBeGreaterThan(10);
  });
