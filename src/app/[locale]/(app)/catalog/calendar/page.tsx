import { BackLink } from '@/components/app/text-link';
import { getFormatter, getTranslations, setRequestLocale } from 'next-intl/server';
import { byMonth } from '@/app/_lib/calendar-view';
import { filterGames, pick, pickName, gameOf, today } from '@/app/_lib/collection-data';
import { requirePageUser } from '@/app/_lib/session';
import { SelectField } from '@/components/app/form-field';
import { LinkTile, TileArrow } from '@/components/app/link-tile';
import { PageHeader, Section } from '@/components/app/page-header';
import { EmptyNote } from '@/components/app/states';
import { Button } from '@/components/ui/button';
import { catalogCalendar, type CalendarSet } from '@/core/catalog/repo/browse';
import { setAddress } from '@/core/catalog/set-address';
import { getPathname } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';

const GAME_PARAM = { de: 'spiel', en: 'game' } as const;

/** Release-Kalender (Spec Kalender §2): liest nur die Daten der Sets; kein Hinweisversand, kein iCal. Filter nach Spiel in der Adresse. */
export default async function CalendarPage({ params, searchParams }: { params: Promise<{ locale: Locale }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const ctx = await requirePageUser(locale);
  const t = await getTranslations({ locale, namespace: 'catalog' });
  const format = await getFormatter({ locale });
  const raw = (await searchParams)[GAME_PARAM[locale]];
  const game = (Array.isArray(raw) ? raw[0] : raw)?.slice(0, 60) ?? '';
  const calendar = catalogCalendar(ctx, { today: today(), gameId: game || undefined });
  const games = filterGames(locale);
  const monthName = (month: string) => format.dateTime(new Date(`${month}-15T12:00:00Z`), { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const part = (id: string, title: string, rows: CalendarSet[], empty: string) => (
    <Section id={id} title={title}>
      {rows.length === 0 ? <EmptyNote>{empty}</EmptyNote> : byMonth(rows).map(group => (
        <section key={group.month} aria-label={monthName(group.month)} className="mb-4 grid gap-2">
          <h3 className="text-small font-normal text-muted-foreground">{monthName(group.month)}</h3>
          <ul className="grid gap-2">
            {group.rows.map(set => {
              const name = pickName({ en: set.nameEn, de: set.nameDe }, locale);
              const gameName = gameOf(set.gameId) ? pick(gameOf(set.gameId)!.names, locale) : set.gameId;
              const date = format.dateTime(new Date(`${set.releaseDate}T12:00:00Z`), { dateStyle: 'medium', timeZone: 'UTC' });
              return (
                <li key={set.id}>
                  <LinkTile prefetch={false} href={{ pathname: '/catalog/[game]/set/[set]', params: { game: set.gameId, set: setAddress(set) } }} hover="tint" className="flex items-center gap-3 p-3.5">
                    <span className="w-24 shrink-0 text-small tabular-nums">{date}</span>
                    <span className="grid min-w-0 flex-1 gap-0.5">
                      <span className="font-normal">{name}</span>
                      <span className="text-note text-muted-foreground">{gameName} · {t('calendarCards', { count: set.cards })}</span>
                    </span>
                    <TileArrow />
                  </LinkTile>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </Section>
  );
  return (
    <>
      <BackLink href="/catalog">{t('calendarBack')}</BackLink>
      <PageHeader title={t('calendarTitle')} description={t('calendarLead')} />
      <form action={getPathname({ href: '/catalog/calendar', locale })} method="get" aria-label={t('calendarFilterLabel')} className="mb-5 flex max-w-md items-end gap-2">
        <SelectField id="calendar-game" label={t('calendarGame')} name={GAME_PARAM[locale]} defaultValue={game} className="min-w-0 flex-1"
          options={[{ value: '', label: t('calendarAllGames') }, ...games.map(g => ({ value: g.id, label: g.name }))]} />
        <Button type="submit" variant="secondary">{t('apply')}</Button>
      </form>
      {part('upcoming', t('calendarUpcoming'), calendar.upcoming, t('calendarNoUpcoming'))}
      {part('recent', t('calendarRecent'), calendar.recent, t('calendarNoRecent'))}
      <p className="mt-6 text-note text-muted-foreground">{t('calendarFootnote')}</p>
    </>
  );
}
