import { NextIntlClientProvider } from 'next-intl';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';
import de from '../../../messages/de.json';
vi.mock('@/i18n/navigation', () => ({ useRouter: () => ({ refresh() {}, replace() {} }) }));
import { ValueRulesForm } from './value-rules-form';

// Spec Abschlag §3: Abschnitt „Bewertung“: Schalter, Prozente je Zustand und je Sprache im Bestand, Hinweis auf den Sprung im Verlauf.
const noop = async () => ({ ok: true as const, data: {} });
const action = Object.assign(noop, { __scoped: true }) as never;
const html = (on: boolean, languages = [{ key: 'de', percent: 50 }]) => renderToStaticMarkup(<NextIntlClientProvider locale="de" messages={de} timeZone="UTC">
  <ValueRulesForm action={action} rules={{ on, conditions: [{ key: 'EX', percent: 85 }, { key: 'PO', percent: 25 }], languages }} /></NextIntlClientProvider>);

test('shows switch, one percent field per condition and language, and the note about the jump', () => {
  const form = html(true);
  expect(form).toContain('role="switch"');
  expect(form).toContain('name="condition:EX"');
  expect(form).toMatch(/name="condition:EX"[^>]*value="85"|value="85"[^>]*name="condition:EX"/);
  expect(form).toContain('name="language:de"');
  expect(form).toContain('Sprung');
  expect(html(false)).toContain('aria-checked="false"');
});

test('without cards in the collection there is no language table', () => {
  expect(html(true, [])).not.toContain('name="language:');
});
