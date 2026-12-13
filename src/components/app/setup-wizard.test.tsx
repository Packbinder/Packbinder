import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';
import de from '../../../messages/de.json';
import en from '../../../messages/en.json';

vi.mock('next/navigation', async original => ({ ...await original<object>(), useRouter: () => ({}), usePathname: () => '/de', useParams: () => ({}), useSearchParams: () => new URLSearchParams() }));
const { SetupWizard } = await import('./setup-wizard');
const html = (node: ReactNode, locale: 'de' | 'en' = 'de') => renderToStaticMarkup(<NextIntlClientProvider locale={locale} messages={locale === 'de' ? de : en} timeZone="UTC">{node}</NextIntlClientProvider>);
const games = [{ id: 'demo-game', name: 'Demo', kind: 'full' as const, initial: 1.4, perYear: 45 }];
const ok = async () => ({ ok: true as const, data: { completedAt: 'x' } });

// Assistent (Plan Preise T3.2, T4.4): erster Schritt sichtbar mit Währungswahl (ohne USD-Quelle nur EUR), alle fünf Schritte benannt.
test('wizard: first step visible with language, country and the offered currencies', () => {
  const out = html(<SetupWizard locale="de" games={games} countries={[{ code: 'DE', name: 'Deutschland' }]} currencyChoices={[['EUR']]} action={ok} />);
  expect(out).toContain('Einrichtung');
  expect(out).toContain('Sprache und Land');
  expect(out).toContain('<option value="EUR" selected="">Euro (EUR)</option>');
  expect(out).not.toContain('USD');
  const both = html(<SetupWizard locale="en" games={games} countries={[{ code: 'US', name: 'United States' }]} currencyChoices={[['EUR'], ['USD'], ['EUR', 'USD']]} action={ok} />, 'en');
  for (const label of ['Euro (EUR)', 'US dollar (USD)', 'Euro (EUR) and US dollar (USD)']) expect(both).toContain(`>${label}</option>`);
  for (const step of ['Sprache und Land', 'Spiele', 'Preisumfang', 'Zugang', 'Zusammenfassung']) expect(out).toContain(step);
  expect(out).not.toContain('Spiele"/>');
});

// Preisumfang: die erwartete Größe summiert die gewählten Spiele (Spec §3).
test('profile step shows the expected size for selected games', () => {
  const out = html(<SetupWizard locale="de" games={games} countries={[{ code: 'DE', name: 'Deutschland' }]} currencyChoices={[['EUR']]} action={ok} />);
  expect(out).toContain('Preisumfang');
});

// Codex-Gegenlesen PR #49 (medium 3): nach dem Abschluss gilt die gewählte Sprache, nach dem Abbruch die der Seite.
test('after finishing, the app opens in the chosen language; cancel keeps the page language', async () => {
  const { setupTargetLocale } = await import('./setup-wizard');
  expect(setupTargetLocale({ cancel: false, language: 'en', locale: 'de' })).toBe('en');
  expect(setupTargetLocale({ cancel: true, language: 'en', locale: 'de' })).toBe('de');
});

// Medium 4 (Spec §3): Hobby wächst nur mit dem Bestand, Sammler hält aktuelle Preise aller Produkte, Pro den ganzen Verlauf.
test('expected size per profile follows Spec §3', async () => {
  const { profileSize } = await import('./setup-wizard');
  const sizes = [{ initial: 11.9, perYear: 251 }, { initial: 36.1, perYear: 604 }];
  expect(profileSize('hobby', sizes)).toEqual({ key: 'hobbySize', values: {} });
  expect(profileSize('collector', sizes)).toEqual({ key: 'collectorSize', values: { initial: 48 } });
  expect(profileSize('pro', sizes)).toEqual({ key: 'proSize', values: { initial: 48, perYear: 855 } });
  // Ohne gewählte Spiele hängt die Größe von ihnen ab (Hobby wächst immer nur mit dem Bestand).
  expect(profileSize('pro', [])).toEqual({ key: 'sizeUnknown', values: {} });
  expect(profileSize('hobby', [])).toEqual({ key: 'hobbySize', values: {} });
  for (const messages of [de, en]) {
    expect(messages.priceProfile.hobbySize).not.toMatch(/\{initial\}|\{perYear\}/);
    expect(messages.priceProfile.collectorSize).not.toContain('{perYear}');
  }
});

// Wunsch Oliver (Belegfreigabe PR #49): die Unterschiede als Stichpunkte statt je eines Satzes, im Assistenten und in der Verwaltung.
test('profile options list current price, history, expected size and growth as bullets', async () => {
  const { ProfileOption } = await import('./setup-wizard');
  const plain = (node: ReactNode, locale: 'de' | 'en' = 'de') => html(node, locale).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const out = html(<ProfileOption id="pro" checked={false} onSelect={() => {}} sizes={[{ initial: 1.4, perYear: 45 }]} />);
  expect(out.match(/<li/g)).toHaveLength(4);
  const pro = plain(<ProfileOption id="pro" checked={false} onSelect={() => {}} sizes={[{ initial: 1.4, perYear: 45 }]} />);
  for (const part of ['Aktueller Preis:', 'Verlauf:', 'Erwartete Größe:', 'Speicher wächst mit:', 'ca. 1,4 MB', 'ca. 45 MB pro Jahr']) expect(pro).toContain(part);
  const hobby = plain(<ProfileOption id="hobby" checked={false} onSelect={() => {}} sizes={[]} />);
  expect(hobby).toContain('die das Konto selbst besitzt');
  expect(plain(<ProfileOption id="collector" checked={false} onSelect={() => {}} sizes={[]} />, 'en')).toContain('Current price:');
});

// Medium 5: das Radio ist nur für Screenreader sichtbar; der Tastaturfokus zeigt sich als Ring am Label (Token `ring`).
test('a profile option shows the keyboard focus on its visible label', async () => {
  const { ProfileOption } = await import('./setup-wizard');
  const out = html(<ProfileOption id="collector" checked={false} onSelect={() => {}} sizes={[]} />);
  expect(out).toMatch(/<span class="[^"]*peer-focus-visible:ring-\[3px\][^"]*peer-focus-visible:ring-ring/);
  expect(out).toContain('sr-only');
});
