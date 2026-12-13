import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';
import de from '../../../messages/de.json';
import en from '../../../messages/en.json';
vi.mock('@/i18n/navigation', () => ({ useRouter: () => ({ refresh() {}, replace() {} }) }));
import { ConfirmedList, UnclassifiedList, type ConfirmedRow, type UnclassifiedRow } from './admin-catalog';
import { AdminCurrencies, MailPanel, OutlierThresholdForm } from './admin-instance';
import { PriceProfileForm } from './admin-prices';
import { SetupNotices } from './admin-setup';
import { JobLog, type JobLogRow } from './job-log';

const html = (node: ReactNode, locale: 'de' | 'en' = 'de') =>
  renderToStaticMarkup(<NextIntlClientProvider locale={locale} messages={locale === 'de' ? de : en} timeZone="UTC">{node}</NextIntlClientProvider>);
const text = (out: string) => out.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const ok = async () => ({ ok: true as const, data: {} });
const actions = { approve: async () => ({ ok: true as const, data: { outcome: 'promoted' as const } }), reject: ok, complete: ok };

const unclassified: UnclassifiedRow[] = [
  { id: 'cand-1', subjectKind: 'candidate', kind: 'card', name: '', game: 'Demo', detail: 'Demo, Karte', confirmations: 0, missing: ['set', 'number'],
    complete: { setId: null, number: '', variants: [], sets: [{ id: 's1', label: 'S1 · Set' }], variantOptions: [{ id: 'v', label: 'Normal' }] } },
  { id: 'u_1', subjectKind: 'own_product', kind: 'sealed', name: 'Kellerkiste', game: 'Demo', detail: 'Demo, Produkt, Booster', confirmations: 1, missing: [] },
];

test('unclassified rows show kind, missing traits, confirmations and approve/reject/complete; empty says so', () => {
  const plain = text(html(<UnclassifiedList rows={unclassified} actions={actions} />));
  for (const part of ['Kandidat', 'eigenes Produkt', 'Set fehlt', 'Nummer fehlt', '1 Bestätigung', 'Freigeben', 'Ablehnen', 'Ergänzen', 'ohne Namen']) expect(plain).toContain(part);
  expect(text(html(<UnclassifiedList rows={[]} actions={actions} />))).toContain('Alles eingeordnet');
  expect(text(html(<UnclassifiedList rows={unclassified} actions={actions} />, 'en'))).toContain('Number missing');
});

test('confirmed rows offer revoke and retire; a retired item has no retire button', () => {
  const rows: ConfirmedRow[] = [
    { id: 'u_2', subjectKind: 'own_product', kind: 'sealed', name: 'Box', game: 'Demo', detail: 'Demo', confirmations: 1, merged: false, retired: false, itemId: 'l_1' },
    { id: 'cand-2', subjectKind: 'candidate', kind: 'card', name: 'Karte', game: 'Demo', detail: 'Demo', confirmations: 0, merged: false, retired: true, itemId: 'l_2' },
  ];
  const out = html(<ConfirmedList rows={rows} actions={{ revoke: ok, retire: ok }} />);
  expect(out.match(/Zurücknehmen/g)).toHaveLength(1);
  expect(out.match(/>Stilllegen/g)).toHaveLength(1);
  expect(text(out)).toContain('stillgelegt');
});

test('job log names jobs, maps known codes to messages and keeps unknown codes as identifiers', () => {
  const rows: JobLogRow[] = [
    { id: 'j1', at: '2026-10-21T04:23:00Z', status: 'error', seconds: 12, errorCode: 'DB_BUSY', job: { kind: 'catalog', name: 'catalog-sync' } },
    { id: 'j2', at: '2026-10-21T06:41:00Z', status: 'error', seconds: null, errorCode: 'SOURCE_HTTP', job: { kind: 'other', name: 'x-job' } },
    { id: 'p1', at: '2026-10-21T06:42:00Z', status: 'off', seconds: null, errorCode: null, job: { kind: 'fetch', name: 'Quelle, Demo, 2026-10-21' } },
  ];
  const plain = text(html(<JobLog rows={rows} />));
  for (const part of ['Katalog-Abgleich', 'gescheitert', '12 s', 'SOURCE_HTTP', 'x-job', 'Preisabruf Quelle, Demo, 2026-10-21', 'Quelle aus']) expect(plain).toContain(part);
  expect(plain).toContain(de.errors.DB_BUSY);
  expect(text(html(<JobLog rows={[]} />))).toContain('kein Job');
});

// Spec SMTP §2.3: der Mailweg mit Server bei SMTP, Resend oder keiner; ohne Mailweg kein Knopf für die Testmail.
test('mail panel names the transport, SMTP with host and port; without one there is no test button', () => {
  const smtp = text(html(<MailPanel status={{ transport: 'smtp', server: 'mail.example.org:587' }} email="admin@example.test" action={ok} />));
  for (const part of ['Mailweg:', 'SMTP (mail.example.org:587)', 'SMTP_URL', 'Testmail senden']) expect(smtp).toContain(part);
  const resend = text(html(<MailPanel status={{ transport: 'resend', server: null }} email="admin@example.test" action={ok} />));
  for (const part of ['Mailweg:', 'Resend', 'RESEND_API_KEY', 'Testmail senden']) expect(resend).toContain(part);
  const none = text(html(<MailPanel status={{ transport: null, server: null }} email="admin@example.test" action={ok} />));
  for (const part of ['Mailweg:', 'keiner', 'RESEND_API_KEY', 'SMTP_URL']) expect(none).toContain(part);
  expect(none).not.toContain('Testmail senden');
  expect(text(html(<MailPanel status={{ transport: 'smtp', server: '[::1]:25' }} email="admin@example.test" action={ok} />, 'en'))).toContain('Mail transport: SMTP ([::1]:25)');
});

test('price scope offers hobby, collector and pro with the current one checked; the outlier threshold shows the local number', () => {
  const preview = async () => ({ ok: true as const, data: { from: 'hobby' as const, to: 'pro' as const, down: false, bytes: 0 } });
  const out = html(<PriceProfileForm profile="collector" preview={preview} change={ok} />);
  for (const part of ['Preisumfang', 'Hobby', 'Sammler', 'Pro', 'Aktuell: Sammler.']) expect(text(out)).toContain(part);
  expect(out).toContain('name="profile" checked="" value="collector"');
  expect(text(html(<PriceProfileForm profile="pro" preview={preview} change={ok} />, 'en'))).toContain('Current: Pro.');
  // Stichpunkte wie im Assistenten (Wunsch Oliver, PR #49), mit der Größe der eingeschalteten Spiele.
  const facts = text(html(<PriceProfileForm profile="hobby" preview={preview} change={ok} sizes={[{ initial: 1.4, perYear: 45 }]} />));
  for (const part of ['Aktueller Preis:', 'Verlauf:', 'Erwartete Größe:', 'Speicher wächst mit:', 'ca. 45 MB pro Jahr']) expect(facts).toContain(part);
  expect(html(<OutlierThresholdForm threshold={0.5} action={ok} />)).toContain('value="0,5"');
  expect(html(<OutlierThresholdForm threshold={0.5} action={ok} />, 'en')).toContain('value="0.5"');
});

// Spec Preise §6 (Plan T3.3): gescheiterter Bootstrap mit „Erneut versuchen“, laufender ohne Knopf, Hinweis „Neu: Preisumfang wählen“.
test('setup notices: failed bootstrap offers retry with step and code, an open one only informs, the profile notice offers keep', () => {
  const notices = (bootstrap: Parameters<typeof SetupNotices>[0]['bootstrap'], profileNotice = false, locale: 'de' | 'en' = 'de') =>
    html(<SetupNotices bootstrap={bootstrap} profileNotice={profileNotice} profile="Hobby" retry={ok} keep={ok} />, locale);
  const failed = notices({ state: 'failed', step: 'prices', code: 'SETUP_PRICES_FAILED' });
  expect(failed).toContain('role="alert"');
  expect(text(failed)).toContain('Die Preise konnten nicht geladen werden (SETUP_PRICES_FAILED).'); expect(text(failed)).toContain('Erneut versuchen');
  expect(text(notices({ state: 'failed', step: 'catalog', code: 'PACKAGE_SIGNATURE' }, false, 'en'))).toContain('The catalog could not be loaded (PACKAGE_SIGNATURE).');
  const running = text(notices({ state: 'running', step: null, code: null }));
  expect(running).toContain('Ersteinrichtung läuft'); expect(running).not.toContain('Erneut versuchen');
  expect(notices({ state: 'done', step: null, code: null })).toBe('');
  const notice = text(notices({ state: null, step: null, code: null }, true));
  expect(notice).toContain('Neu: Preisumfang wählen'); expect(notice).toContain('Hobby behalten');
});

// Preise T4.7 (Spec §7.7a, §7.7b): „Währungen“ statt „Quellen“; je Währung Spiele und Herkunft, Rechtshinweis bei einer Quelle, die per
// Vorgabe aus ist; bei einer Quelle heißt der Schalter wie die Währung.
test('currencies: one switch per currency with its games and origin; USD carries the legal note', () => {
  const rows = [
    { currency: 'EUR', sources: [{ id: 'cardmarket', name: 'Cardmarket', enabled: true, defaultEnabled: true }], games: ['Demo', 'Magic: The Gathering'] },
    { currency: 'USD', sources: [{ id: 'tcgcsv', name: 'TCGplayer', enabled: false, defaultEnabled: false }], games: ['Demo'] },
  ];
  const out = html(<AdminCurrencies rows={rows} action={ok} />);
  const plain = text(out);
  expect(out).toMatch(/<label[^>]*for="currency-EUR"[^>]*>Euro \(EUR\)<\/label>/);
  expect(out).toMatch(/<button[^>]*role="switch"[^>]*id="currency-USD"/);
  expect(plain).toContain('Preise aus Cardmarket für Demo, Magic: The Gathering');
  expect(plain).toContain('Preise aus TCGplayer für Demo');
  expect(plain).toContain('ohne Lizenz');
  expect(plain.match(/ohne Lizenz/g)).toHaveLength(1);
  expect(text(html(<AdminCurrencies rows={[]} action={ok} />))).toContain('Keine Währung');
  expect(text(html(<AdminCurrencies rows={rows} action={ok} />, 'en'))).toContain('Prices from TCGplayer for Demo');
});

test('job details show code, safe explanation and game in both languages', () => {
  const rows: JobLogRow[] = [{ id: 'failed', at: '2026-11-25T06:18:00Z', status: 'error', seconds: 1, errorCode: 'NOT_FOUND', errorDetail: 'gameUnavailable', gameName: 'Cardfight!! Vanguard', job: { kind: 'catalog', name: 'catalog-sync' } }];
  for (const [locale, message] of [['de', 'Spiel nicht eingeschaltet oder unbekannt'], ['en', 'Game is disabled or unknown']]) {
    const out = text(html(<JobLog rows={rows} />, locale as 'de' | 'en'));
    expect(out).toContain(`NOT_FOUND: ${message}`);
    expect(out).toContain('Cardfight!! Vanguard');
  }
});
