import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';
import de from '../../../messages/de.json';
import en from '../../../messages/en.json';
vi.mock('@/i18n/navigation', () => ({ useRouter: () => ({ refresh() {}, replace() {} }) }));
vi.mock('@/app/_lib/correction-actions', () => ({ proposeCorrectionAction: async () => ({ ok: true, data: {} }), withdrawCorrectionAction: async () => ({ ok: true, data: {} }) }));
import { CorrectButton, CorrectionForm, CorrectionReviewList, type CorrectionTarget } from './catalog-correction';

// Spec Katalog korrigieren §3.1: Symbolknopf an der Katalogzeile, Dialog mit Feld, heutigem Wert, neuem Wert und Notiz; eigener Vorschlag sichtbar.
const html = (node: ReactNode, locale: 'de' | 'en' = 'de') =>
  renderToStaticMarkup(<NextIntlClientProvider locale={locale} messages={locale === 'de' ? de : en} timeZone="UTC">{node}</NextIntlClientProvider>);
const card: CorrectionTarget = { itemId: 'c1', name: 'Synthetic Card', kind: 'card', current: { nameEn: 'Synthetic Card', nameDe: 'Probekarte', number: '7', rarity: 'Rare' },
  missingVariants: [{ id: 'reverse', label: 'Reverse Holo' }], rarities: ['Common', 'Rare'], pending: [] };
const sealed: CorrectionTarget = { ...card, itemId: 's1', name: 'Synthetic Box', kind: 'sealed', current: { nameEn: 'Synthetic Box', nameDe: null, number: null, rarity: null }, missingVariants: [], rarities: [] };

test('the icon button names the object in both languages; a pending own proposal shows with withdraw', () => {
  expect(html(<CorrectButton target={card} />)).toContain('aria-label="Korrigieren: Synthetic Card"');
  expect(html(<CorrectButton target={card} />, 'en')).toContain('aria-label="Correct: Synthetic Card"');
  expect(html(<CorrectButton target={card} />)).not.toContain('Korrektur beantragt');
  const pending = html(<CorrectButton target={{ ...card, pending: [{ id: 'p1', field: 'number', value: '8' }] }} />);
  expect(pending).toContain('Korrektur beantragt'); expect(pending).toContain('Nummer: 8');
  expect(pending).toContain('aria-label="Korrekturvorschlag zurückziehen: Nummer"');
});

test('the form offers the fields of the kind, shows today’s value and only missing variants', () => {
  const form = html(<CorrectionForm target={card} field="number" onField={() => {}} pending={false} />);
  for (const label of ['Name (englisch)', 'Name (deutsch)', 'Nummer', 'Seltenheit', 'Variante ergänzen: Reverse Holo']) expect(form).toContain(label);
  expect(form).not.toContain('Variante ergänzen: Normal');
  expect(form).toContain('Heute: 7'); expect(form).toContain('name="value"'); expect(form).toContain('name="note"'); expect(form).toContain('maxLength="500"');
  const variant = html(<CorrectionForm target={card} field="variant:reverse" onField={() => {}} pending={false} />);
  expect(variant).not.toContain('name="value"');
  const box = html(<CorrectionForm target={sealed} field="nameEn" onField={() => {}} pending={false} />);
  expect(box).toContain('Name (englisch)'); expect(box).not.toContain('Nummer'); expect(box).not.toContain('Seltenheit');
  // Seltenheit: Auswahl aus den Seltenheiten des Spiels oder Freitext.
  const rarity = html(<CorrectionForm target={card} field="rarity" onField={() => {}} pending={false} />);
  expect(rarity).toContain('<option value="Common">'); expect(rarity).toContain('maxLength="60"');
});

test('review rows show object, field, today and proposed value and the note, never an account', () => {
  const out = html(<CorrectionReviewList rows={[{ id: 'p1', name: 'Synthetic Card', game: 'Demo', field: 'nameDe', fieldLabel: 'Name (deutsch)', current: 'Probekarte', value: '', note: 'steht so auf der Karte' }]} confirm={Object.assign(async () => ({ ok: true as const, data: { outcome: 'recorded' as const } }), { __scoped: true }) as never} />);
  expect(out).toContain('Synthetic Card'); expect(out).toContain('Name (deutsch)'); expect(out).toContain('Probekarte'); expect(out).toContain('(leer)'); expect(out).toContain('steht so auf der Karte');
  expect(out).toContain('aria-label="Korrektur bestätigen: Synthetic Card"');
});
