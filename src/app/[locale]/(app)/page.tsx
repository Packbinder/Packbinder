import { getTranslations, setRequestLocale } from 'next-intl/server';
import { filterGames } from '@/app/_lib/collection-data';
import { currencyTotals, marketNotes, toTotals } from '@/app/_lib/collection-view';
import { today } from '@/app/_lib/collection-data';
import { PriceAlertsTile } from '@/components/app/price-alerts-tile';
import { PriceFooter } from '@/components/app/price-footer';
import { requirePageUser } from '@/app/_lib/session';
import { FirstRun, NothingYet } from '@/components/app/collection-states';
import { PageHeader, Section } from '@/components/app/page-header';
import { AfterDiscount, PriceNotice, TotalsHero, ValueHints } from '@/components/app/value';
import { ValueRows, ValueTile } from '@/components/app/value-tile';
import { listFolders } from '@/core/collection/commands';
import { entryCounts, salesSummary } from '@/core/collection/repo/list';
import { SalesTile } from '@/components/app/sales-tile';
import { ARCHIVE_PARAM } from '@/components/app/archive-view';
import { priceAlerts } from '@/core/pricing/alerts';
import { collectionValue } from '@/core/pricing/value';
import { accountCurrencies } from '@/core/pricing/currency';
import { getRuntime } from '@/core/runtime';
import { catalogStepDone, setupStatus } from '@/core/setup/state';
import { SetupProgress, setupProgressView } from '@/components/app/setup-progress';
import { Link, redirect } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';

/**
 * Übersicht (Spec §8.2): oben Gesamtwert, Einstand, Differenz und Datenstand mit „davon Karten/Sealed“, darunter Kacheln je
 * Spiel, die Kachel „Verkäufe“ (Spec Verkaufen §2) und je Ordner; davor die Kachel „Preis-Hinweise“, nur eingeschaltet und mit Hinweis. Graph und Aufteilung stehen auf der Bestand-Oberseite, damit sich nichts doppelt (Plan M5, D2).
 * Ersteinrichtung (Plan Preise T3.2, Spec §6): ein Admin auf einer frischen Instanz (ohne Marker) landet im Assistenten;
 * danach nie wieder. Andere Konten sehen die Übersicht ohne Bestand wie bisher. Je Kontowährung ein eigener Kopf, nie eine Summe über
 * Währungen (Plan Preise T4.7a); Kacheln zeigen die Währungen untereinander.
 */
export default async function Home({ params }: { params: Promise<{ locale: Locale }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const ctx = await requirePageUser(locale);
  const { db } = getRuntime();
  const setup = ctx.role === 'admin' ? setupStatus(db) : null;
  if (setup && !setup.completedAt) redirect({ href: '/setup', locale });
  // Ladehinweis der Ersteinrichtung (Spec Erster Start §1): nur für Admins, in jedem Zweig direkt unter dem Seitenkopf.
  const progress = setup && setupProgressView(setup, catalogStepDone(db));
  const setupNotice = progress && <SetupProgress view={progress} />;
  const t = await getTranslations({ locale, namespace: 'overview' });
  const tc = await getTranslations({ locale, namespace: 'collection' });
  const games = filterGames(locale);
  if (!games.length) return <><PageHeader title={t('title')} />{setupNotice}<FirstRun admin={ctx.role === 'admin'} /></>;
  const [value, counts, folders, currencies, sales] = await Promise.all([collectionValue(ctx), entryCounts(ctx), listFolders(ctx), accountCurrencies(ctx), salesSummary(ctx)]);
  // Verkäufe (Spec Verkaufen §2): die Kachel steht auch ohne aktiven Posten; „Noch nichts“ nur ohne aktive und ohne verkaufte Posten.
  // `flush`: In der Übersicht mit Bestand setzt die Umgebung den Abstand der Abschnitte.
  const salesSection = (flush = false) => sales.sales > 0 && (
    <Section flush={flush} id="sales" title={t('sales')}>
      <SalesTile summary={sales} links={[{ href: { pathname: '/collection/cards', query: { archiv: ARCHIVE_PARAM.sold } }, label: t('salesLink') },
        { href: { pathname: '/collection/sealed', query: { archiv: ARCHIVE_PARAM.sold } }, label: t('salesLinkSealed') }]} />
    </Section>
  );
  // Datenstand am Wert nur, wenn er auffällt; Quellen der sichtbaren Marktwerte ganz unten (Spec Preise §7.7b).
  const day = today();
  // Preis-Hinweise (Spec Preis-Hinweise §1): gerechnet nur mit eingeschaltetem Schalter; die Kachel steht auch ohne aktiven Posten, ein Wunschlisten-Konto kann Zielpreise haben.
  const alerts = await priceAlerts(ctx, { today: day });
  const alertsSection = (flush = false) => alerts.count > 0 && <Section flush={flush} id="alerts" title={t('alerts')}><PriceAlertsTile view={alerts} /></Section>;
  if (!counts.total) return <><PageHeader title={t('title')} />{setupNotice}{alertsSection()}{salesSection() || (alertsSection() ? <div className="mt-8"><NothingYet /></div> : <NothingYet />)}</>;
  const totals = currencyTotals(value, currencies, s => s.total, day);
  const total = totals[0];
  const shown = totals.map(p => value.byCurrency[p.currency]);
  const withEntries = games.filter(g => value.byGame[g.id]);
  return (
    <>
      {/* Die Hauptsache der Seite ist die Zahl (Richtung, Regel 1): Der Seitenname wird zur Kennung darüber. */}
      <PageHeader quiet title={t('title')} />
      {setupNotice}
      <div className="grid gap-10">
        {shown.map((s, i) => (
          <TotalsHero key={totals[i].currency} compact={i > 0} total={totals[i]} cards={toTotals(s.byKind.card, totals[i].currency, day)} sealed={toTotals(s.byKind.sealed, totals[i].currency, day)}
            named={totals.length > 1} />
        ))}
      </div>
      <div className="mt-6 grid gap-1">
        {value.valueRulesOn && <AfterDiscount />}
        <PriceNotice totals={totals} className="mb-0" />
        <ValueHints totals={total} action={total.withoutValue > 0 && <Link href={{ pathname: '/collection/cards', query: { sort: 'value' } }} className="w-fit text-foreground underline underline-offset-4">{t('withoutValueLink')}</Link>} />
      </div>
      {/* Abschnitte weit voneinander, ihr Inhalt eng am Titel (Richtung, Regel 6). */}
      <div className="mt-14 grid grid-cols-1 gap-14">
        {alertsSection(true)}
        {withEntries.length > 0 && (
          <Section flush id="games" title={t('games')}>
            <ValueRows linked>
              {withEntries.map(g => <ValueTile key={g.id} title={g.name} totals={currencyTotals(value, currencies, s => s.byGame[g.id], day)} href={{ pathname: '/collection/[game]', params: { game: g.id } }} />)}
            </ValueRows>
          </Section>
        )}
        {salesSection(true)}
        <Section flush id="folders" title={t('folders')}>
          <ValueRows>
            {folders.map(f => <ValueTile key={f.id} title={f.name} totals={currencyTotals(value, currencies, s => s.byFolder[f.id], day)} meta={tc('folderEntries', { count: counts.byFolder[f.id] ?? 0 })} />)}
            <ValueTile title={t('noFolder')} totals={currencyTotals(value, currencies, s => s.byFolder[''], day)} meta={tc('folderEntries', { count: counts.byFolder[''] ?? 0 })} />
          </ValueRows>
        </Section>
      </div>
      <PriceFooter notes={marketNotes(value, totals.map(p => p.currency))} discounted={!!value.valueRulesOn} />
    </>
  );
}
