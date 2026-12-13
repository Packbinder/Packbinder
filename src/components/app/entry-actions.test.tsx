import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';
import de from '../../../messages/de.json';
import en from '../../../messages/en.json';
vi.mock('@/i18n/navigation', () => ({ useRouter: () => ({ refresh() {}, replace() {} }) }));
import { EntryActions, type EditableEntry } from './entry-actions';

// Spec Umzug §2.2: Ein zurückgehaltenes importiertes eigenes Produkt gibt sein Eigentümer am Posten zur Prüfung.
const html = (node: ReactNode, locale: 'de' | 'en' = 'de') =>
  renderToStaticMarkup(<NextIntlClientProvider locale={locale} messages={locale === 'de' ? de : en} timeZone="UTC">{node}</NextIntlClientProvider>);
const noop = async () => ({ ok: true as const, data: {} });
const entry: EditableEntry = { id: 'e1', name: 'Synthetic Box', kind: 'sealed', quantity: 1, language: 'en', condition: 'sealed', variant: null, purchaseMinor: null,
  purchaseCurrency: 'EUR', purchaseDate: null, folderId: null, note: '', languages: ['en'], variants: [], currencies: ['EUR'], ownProductId: 'u_1', reviewHeld: true };
const scoped = (fn: typeof noop) => Object.assign(fn, { __scoped: true }) as never;

test('a held own product offers "submit for review", others do not', () => {
  const held = html(<EntryActions entry={entry} folders={[]} update={scoped(noop)} remove={scoped(noop)} release={scoped(noop)} />);
  expect(held).toContain('aria-label="Synthetic Box zur Prüfung geben"');
  expect(html(<EntryActions entry={entry} folders={[]} update={scoped(noop)} remove={scoped(noop)} release={scoped(noop)} />, 'en')).toContain('aria-label="Submit Synthetic Box for review"');
  expect(html(<EntryActions entry={{ ...entry, reviewHeld: false }} folders={[]} update={scoped(noop)} remove={scoped(noop)} release={scoped(noop)} />)).not.toContain('zur Prüfung geben');
  expect(html(<EntryActions entry={{ ...entry, ownProductId: null, reviewHeld: false }} folders={[]} update={scoped(noop)} remove={scoped(noop)} />)).not.toContain('zur Prüfung geben');
});

// Spec Verkaufen §1: aktiv „Verkaufen“; verkauft „Verkauf bearbeiten“ und „Doch nicht verkauft“ statt „Bearbeiten“; geöffnet keins davon.
test('active entries offer sell; sold entries offer edit sale and take back instead of edit', () => {
  const sale = (status: 'active' | 'opened' | 'sold') => ({ actions: { sell: scoped(noop), update: scoped(noop), unsell: scoped(noop) }, timezone: 'UTC', status,
    data: status === 'sold' ? { date: '2026-10-20', priceMinor: 400, currency: 'EUR', feesMinor: null, platform: null } : null });
  const render = (status: 'active' | 'opened' | 'sold', locale: 'de' | 'en' = 'de') =>
    html(<EntryActions entry={{ ...entry, reviewHeld: false }} folders={[]} update={scoped(noop)} remove={scoped(noop)} sale={sale(status)} />, locale);
  expect(render('active')).toContain('aria-label="Synthetic Box verkaufen"');
  expect(render('active')).toContain('aria-label="Synthetic Box bearbeiten"');
  expect(render('active', 'en')).toContain('aria-label="Sell Synthetic Box"');
  const sold = render('sold');
  expect(sold).toContain('aria-label="Verkauf von Synthetic Box bearbeiten"');
  expect(sold).toContain('aria-label="Synthetic Box: doch nicht verkauft"');
  expect(sold).not.toContain('aria-label="Synthetic Box bearbeiten"');
  expect(sold).not.toContain('aria-label="Synthetic Box verkaufen"');
  expect(sold).toContain('aria-label="Synthetic Box löschen"');
  expect(render('opened')).not.toMatch(/verkauf/i);
});

// Spec Bestellt §2: Am bestellten Posten „Eingetroffen“, Bearbeiten und Löschen; nicht Verkaufen und keine Fotofreigabe.
test('ordered entries offer arrived, edit and delete, but neither sell nor photo release', () => {
  const sale = { actions: { sell: scoped(noop), update: scoped(noop), unsell: scoped(noop) }, timezone: 'UTC', status: 'ordered' as const, data: null };
  const photo = { has: true, remove: scoped(noop), release: { pending: false, action: scoped(noop) } };
  const render = (locale: 'de' | 'en' = 'de') => html(<EntryActions entry={{ ...entry, reviewHeld: false }} folders={[]} update={scoped(noop)} remove={scoped(noop)} sale={sale} photo={photo} arrive={scoped(noop)} />, locale);
  const ordered = render();
  expect(ordered).toContain('aria-label="Synthetic Box ist eingetroffen"');
  expect(render('en')).toContain('aria-label="Synthetic Box has arrived"');
  expect(ordered).toContain('aria-label="Synthetic Box bearbeiten"');
  expect(ordered).toContain('aria-label="Synthetic Box löschen"');
  expect(ordered).not.toContain('aria-label="Synthetic Box verkaufen"');
  expect(ordered).not.toContain('freigeben');
  // Aktive Posten bieten es nicht an.
  expect(html(<EntryActions entry={{ ...entry, reviewHeld: false }} folders={[]} update={scoped(noop)} remove={scoped(noop)} sale={{ ...sale, status: 'active' }} arrive={scoped(noop)} />)).not.toContain('eingetroffen');
});
