import { createFormatter, createTranslator } from 'next-intl';
import de from '../../../messages/de.json';
import en from '../../../messages/en.json';
import type { MonthMovers, MonthReview, Mover } from './review';

// Text des Monatsberichts (Spec Monatsbericht §2.3): reine Funktion über den Zahlen der Seite Monatsrückblick. Nie Beträge aus Kaufpreis,
// Einstand, Gewinn, Erlös, Gebühren oder Ersatz: die Mail verlässt das Gerät, der Privatmodus ist dort unsichtbar.
export type MonthlyReportOptions = {
  locale: 'de' | 'en'; reviewUrl: string; unsubscribeUrl: string;
  /** Preisquellen der gezeigten Marktwerte mit Datenstand, wie `PriceFooter`; Namen stehen nie am Wert. */ notes: { name: string; day: string | null }[];
  /** Abschlag eingeschaltet (Spec Abschlag §3). */ discounted: boolean;
};

export function monthlyReportText(review: MonthReview, movers: MonthMovers, opts: MonthlyReportOptions): { subject: string; text: string } {
  const t = createTranslator({ locale: opts.locale, messages: opts.locale === 'en' ? en : de, namespace: 'mail' });
  const format = createFormatter({ locale: opts.locale, timeZone: 'UTC' });
  const money = (minor: number, currency: string, signed = false) => format.number(minor / 100, { style: 'currency', currency, signDisplay: signed ? 'exceptZero' : 'auto' });
  const percent = (value: number) => format.number(value / 100, { style: 'percent', signDisplay: 'exceptZero', maximumFractionDigits: 1 });
  const date = (day: string) => format.dateTime(new Date(`${day}T12:00:00Z`), { dateStyle: 'medium' });
  const month = format.dateTime(new Date(`${review.month}-15T12:00:00Z`), { month: 'long', year: 'numeric' });
  const name = (m: Mover) => {
    const own = opts.locale === 'de' ? m.nameDe ?? m.nameEn : m.nameEn;
    const set = m.setNameEn ? (opts.locale === 'de' ? m.setNameDe ?? m.setNameEn : m.setNameEn) : null;
    const detail = [set, m.number].filter(Boolean).join(' · ');
    return detail ? `${own} (${detail})` : own;
  };
  const list = (title: string, rows: Mover[], currency: string) => rows.length === 0 ? [t('reportNoMovers', { title })]
    : [`${title}:`, ...rows.map(m => t('reportMover', { name: name(m), amount: money(m.changeMinor, currency, true), percent: percent(m.percent) }))];

  const blocks = review.byCurrency.map(part => {
    const lines = review.byCurrency.length > 1 ? [t('reportCurrency', { currency: part.currency })] : [];
    // Nur der Marktanteil: ein Betrag oder eine Veränderung mit Kaufpreis-Ersatz verriete den Einstand (Gegenlesen PR #132).
    if (part.fallbackOnly || part.marketMinor === null) lines.push(t('reportNoMarket'));
    else {
      lines.push(t('reportValue', { value: money(part.marketMinor, part.currency), days: part.days, total: part.monthDays }));
      if (part.changeMinor === null || part.marketChangeMinor === null) lines.push(t('reportNoComparison'));
      else {
        const amount = money(part.marketChangeMinor, part.currency, true);
        lines.push(part.marketChangePercent === null ? t('reportChange', { amount }) : t('reportChangePercent', { amount, percent: percent(part.marketChangePercent) }));
      }
      if (part.withFallback) lines.push(t('reportMarketOnly'));
    }
    const shown = movers.byCurrency[part.currency] ?? { top: [], flop: [] };
    lines.push(...list(t('reportTop'), shown.top, part.currency), ...list(t('reportFlop'), shown.flop, part.currency));
    return lines.join('\n');
  });
  const sources = opts.notes.map(note => note.day ? t('reportSource', { name: note.name, date: date(note.day) }) : note.name);
  const footer = [t('reportLink', { url: opts.reviewUrl })];
  if (sources.length) footer.push(t('reportSources', { sources: [...sources, ...(opts.discounted ? [t('reportDiscounted')] : [])].join(' · ') }));
  if (review.importedUntil) footer.push(t('reportImported', { date: date(review.importedUntil) }));
  const text = [t('reportIntro', { month }), ...blocks, [t('reportNewEntries', { count: review.newEntries }), t('reportSales', { count: review.sales.sales })].join('\n'),
    footer.join('\n'), t('reportUnsubscribe', { url: opts.unsubscribeUrl })].join('\n\n');
  return { subject: t('reportSubject', { month }), text };
}
